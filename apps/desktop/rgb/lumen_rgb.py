#!/usr/bin/env python3
"""Lumen RGB helper: drives HID LampArray devices (usage page 0x59) over Linux hidraw.

Spawned by apps/desktop/rgb.cjs. Speaks JSON lines: one command per line on stdin, replies and
events on stdout. Node has no ioctl, so all device I/O lives here (python3 stdlib only).

Safety: the lamps go back to the device's own firmware effect (LampArray "autonomous mode") on
`restore`, on stdin EOF, on SIGTERM/SIGINT/SIGHUP, on any crash (top-level finally) and when the
Electron main process goes quiet for WATCHDOG_S while Lumen controls the lamps. The ASUS
"save to flash" command is only ever sent by `save_flash` with `confirm: true`.
"""

import base64
import errno
import fcntl
import json
import os
import select
import signal
import struct
import subprocess
import sys
import time

SYS_HIDRAW = '/sys/class/hidraw'
RESCAN_S = 2.0
WATCHDOG_S = 3.0
AUDIO_RATE = 22050  # Hz, mono s16 for the music effects
# Errors that mean the node vanished (unplugged); a stall (EPIPE) or timeout keeps it.
GONE = {errno.ENODEV, errno.ENOENT, errno.ESHUTDOWN, errno.ENXIO}

# LampArray collection usages -> role (HID Usage Tables, page 0x59).
LAMP_REPORTS = {0x02: 'attributes', 0x20: 'request', 0x22: 'response', 0x50: 'multi', 0x60: 'range', 0x70: 'control'}
# Fallback report ids/sizes (ASUS ROG Strix Scope II) when the descriptor walk finds nothing.
FALLBACK_IDS = {'attributes': 1, 'request': 2, 'response': 3, 'multi': 4, 'range': 5, 'control': 6}

ASUS_VID = 0x0B05
ASUS_SAVE_FLASH = bytes([0x50, 0x55])
ASUS_WAVE_MODES = {4, 5}  # Wave, Ripple: colour stops over three packets


def _ioc(direction, nr, size):
    return (direction << 30) | (size << 16) | (ord('H') << 8) | nr


def set_feature(fd, data):
    buf = bytearray(data)
    fcntl.ioctl(fd, _ioc(3, 0x06, len(buf)), buf)


def get_feature(fd, report_id, size):
    buf = bytearray(size)
    buf[0] = report_id
    n = fcntl.ioctl(fd, _ioc(3, 0x07, size), buf, True)
    return bytes(buf[:n if 0 <= n <= size else size])


def send(obj):
    try:
        sys.stdout.write(json.dumps(obj, separators=(',', ':')) + '\n')
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


def log(*args):
    print('[lumen-rgb]', *args, file=sys.stderr, flush=True)


# ------------------------------------------------------------------ report descriptor


def parse_descriptor(data):
    """Walks a HID report descriptor. Returns application collections (page, usage), LampArray
    report ids by role, feature/input/output report sizes in bytes (incl. report id byte) and the
    number of lamp slots in a multi update, plus the key fields of keyboard input reports."""
    apps, lamp_ids, keys = [], {}, []
    in_pos = {}  # report id -> bit position of the next input field
    bits = {'in': {}, 'out': {}, 'feat': {}}
    multi_slots = 0
    g = {'page': 0, 'size': 0, 'count': 0, 'rid': 0}
    stack, usages, collections = [], [], []
    umin = umax = None
    i = 0
    while i < len(data):
        b = data[i]
        if b == 0xFE:  # long item
            i += 3 + (data[i + 1] if i + 1 < len(data) else 0)
            continue
        size = (0, 1, 2, 4)[b & 3]
        typ, tag = (b >> 2) & 3, b >> 4
        val = int.from_bytes(data[i + 1:i + 1 + size], 'little')
        i += 1 + size
        if typ == 1:
            if tag == 0:
                g['page'] = val
            elif tag == 7:
                g['size'] = val
            elif tag == 8:
                g['rid'] = val
            elif tag == 9:
                g['count'] = val
            elif tag == 10:
                stack.append(dict(g))
            elif tag == 11 and stack:
                g = stack.pop()
        elif typ == 2:
            if tag == 0:
                usages.append((val >> 16, val & 0xFFFF) if size == 4 else (g['page'], val))
            elif tag == 1:
                umin = val & 0xFFFF
            elif tag == 2:
                umax = val & 0xFFFF
        elif typ == 0:
            if tag == 0xA:
                page, usage = usages[0] if usages else (g['page'], 0)
                if val == 1 and not collections:
                    apps.append((page, usage))
                collections.append((page, usage))
            elif tag == 0xC:
                if collections:
                    collections.pop()
            elif tag in (8, 9, 0xB):
                kind = {8: 'in', 9: 'out', 0xB: 'feat'}[tag]
                rid = g['rid']
                bits[kind][rid] = bits[kind].get(rid, 0) + g['size'] * g['count']
                if kind == 'in':
                    pos = in_pos.get(rid, 0)
                    in_pos[rid] = pos + g['size'] * g['count']
                    # Key fields (usage page 7) of a keyboard: modifier/NKRO bitmaps and key arrays.
                    if collections and collections[0] == (0x01, 0x06) and g['page'] == 0x07 and not val & 1:
                        keys.append({'rid': rid, 'pos': pos, 'size': g['size'], 'count': g['count'], 'var': bool(val & 2),
                                     'min': umin or 0, 'max': umax if umax is not None else 0,
                                     'usages': [u for p_, u in usages if p_ == 0x07]})
                if kind == 'feat':
                    for page, usage in reversed(collections):
                        if page == 0x59 and usage in LAMP_REPORTS:
                            lamp_ids.setdefault(LAMP_REPORTS[usage], rid)
                            if usage == 0x50 and usages and all(u == (0x59, 0x21) for u in usages):
                                multi_slots = g['count']
                            break
            usages = []
            umin = umax = None
    sizes = {k: {rid: (n + 7) // 8 + (1 if rid else 0) for rid, n in v.items()} for k, v in bits.items()}
    return {'apps': apps, 'lamp_ids': lamp_ids, 'sizes': sizes, 'multi_slots': multi_slots, 'keys': keys}


def decode_keys(fields, data):
    """Pressed HID keyboard usages in one input report."""
    rid = data[0] if fields and fields[0]['rid'] else 0
    body = data[1:] if rid else data
    value = int.from_bytes(body, 'little')
    down = set()
    for f in fields:
        if f['rid'] != rid:
            continue
        mask = (1 << f['size']) - 1
        for i in range(f['count']):
            v = (value >> (f['pos'] + i * f['size'])) & mask
            if f['var']:
                if v:
                    down.add(f['usages'][i] if i < len(f['usages']) else f['min'] + i)
            elif v > 3:  # 0 = none, 1..3 = error codes
                down.add(f['min'] + v)
    return down


# --------------------------------------------------------------------------- sysfs


def read_text(path):
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            return f.read()
    except OSError:
        return ''


def node_info(name):
    base = os.path.join(SYS_HIDRAW, name, 'device')
    env = {}
    for line in read_text(os.path.join(base, 'uevent')).splitlines():
        k, _, v = line.partition('=')
        env[k] = v
    try:
        bus, vid, pid = (int(x, 16) for x in env.get('HID_ID', '0:0:0').split(':'))
    except ValueError:
        bus, vid, pid = 0, 0, 0
    real = os.path.realpath(base)
    iface_dir = os.path.dirname(real)
    iface = os.path.basename(iface_dir)
    try:
        desc = open(os.path.join(base, 'report_descriptor'), 'rb').read()
    except OSError:
        desc = b''
    return {
        'node': name,
        'path': '/dev/' + name,
        'bus': bus,
        'vid': vid,
        'pid': pid,
        'name': env.get('HID_NAME', name).strip(),
        'uniq': env.get('HID_UNIQ', ''),
        # USB: .../1-2/1-2:1.4/0003:...; siblings share the USB device directory.
        'usb': os.path.dirname(iface_dir) if ':' in iface else iface_dir,
        'iface': iface.rsplit('.', 1)[-1] if ':' in iface else '',
        'desc': parse_descriptor(desc),
    }


def is_wireless(info):
    name = info['name'].upper()
    return info['bus'] == 5 or any(w in name for w in ('RECEIVER', 'DONGLE', 'WIRELESS RECEIVER', 'EMPFÄNGER'))


# ------------------------------------------------------------------------- devices


class Node:
    """One hidraw node with a LampArray application collection."""

    def __init__(self, info, cache):
        self.info = info
        self.fd = None
        d = info['desc']
        self.ids = dict(FALLBACK_IDS)
        self.ids.update(d['lamp_ids'])
        self.feat = d['sizes']['feat']
        self.slots = d['multi_slots'] or 8
        self.host = False  # Lumen controls the lamps (autonomous off)
        self.last = None  # last colours sent, bytes (3 per lamp)
        self.pending = None
        self.next_ok = 0.0
        self.unlocked = False
        self.stats = [0, 0, 0.0]  # frames written, reports sent, seconds spent
        self.fd = os.open(info['path'], os.O_RDWR | os.O_NONBLOCK)
        try:
            self._read_layout(cache)
        except Exception:
            os.close(self.fd)
            raise

    def size(self, role, fallback):
        return self.feat.get(self.ids[role], fallback)

    def _read_layout(self, cache):
        a = get_feature(self.fd, self.ids['attributes'], max(23, self.size('attributes', 23)))
        count, w, h, depth, kind, min_us = struct.unpack_from('<HIIIII', a, 1)
        self.count, self.width, self.height, self.depth, self.kind = count, w, h, depth, kind
        self.min_s = max(min_us, 8000) / 1e6
        key = '%04x:%04x:%d:%d:%d' % (self.info['vid'], self.info['pid'], count, w, h)
        lamps = cache.get(key)
        if not lamps or len(lamps) != count:
            lamps = []
            for lamp in range(count):
                req = bytearray(self.size('request', 3))
                req[0] = self.ids['request']
                struct.pack_into('<H', req, 1, lamp)
                set_feature(self.fd, req)
                r = get_feature(self.fd, self.ids['response'], max(29, self.size('response', 29)))
                _, x, y, z, _lat, purposes = struct.unpack_from('<HIIIII', r, 1)
                key_code = r[28] if len(r) > 28 else 0
                lamps.append([x, y, z, key_code, purposes])
            cache[key] = lamps
            cache['dirty'] = True
        self.lamps = lamps

    @property
    def group(self):
        # Same keyboard over cable and receiver reports the same bounding box.
        return '%04x-%d-%d-%d' % (self.info['vid'], self.width, self.height, self.kind)

    def close(self):
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def control(self, autonomous):
        buf = bytearray(self.size('control', 2))
        buf[0] = self.ids['control']
        buf[1] = 1 if autonomous else 0
        set_feature(self.fd, buf)
        self.host = not autonomous
        self.last = None

    def read_autonomous(self):
        # Some firmware (ASUS) answers this report with zero bytes: None = not readable.
        r = get_feature(self.fd, self.ids['control'], max(2, self.size('control', 2)))
        return r[1] if len(r) > 1 else None

    def _range(self, start, end, rgb, final):
        buf = bytearray(self.size('range', 10))
        buf[0] = self.ids['range']
        buf[1] = 1 if final else 0
        struct.pack_into('<HH', buf, 2, start, end)
        buf[6:10] = bytes((rgb[0], rgb[1], rgb[2], 255))
        return buf

    def _multi(self, lamps, frame, final):
        n = self.slots
        buf = bytearray(self.size('multi', 3 + n * 6))
        buf[0] = self.ids['multi']
        buf[1] = len(lamps)
        buf[2] = 1 if final else 0
        for j, lamp in enumerate(lamps):
            struct.pack_into('<H', buf, 3 + j * 2, lamp)
            o = 3 + n * 2 + j * 4
            buf[o:o + 4] = bytes((frame[lamp * 3], frame[lamp * 3 + 1], frame[lamp * 3 + 2], 255))
        return buf

    def write_frame(self, frame):
        """Sends only the lamps that changed; one range update when all lamps share a colour."""
        if not self.host:
            self.control(False)
        n = self.count
        frame = frame[:n * 3].ljust(n * 3, b'\0')
        reports = []
        last = self.last
        if frame == frame[:3] * n:
            if last != frame:
                reports.append(('range', 0, n - 1, frame[:3]))
            sent = list(range(n))
        else:
            # Tiny differences are invisible but cost a USB transfer each: skip them.
            changed = [i for i in range(n) if last is None or max(abs(last[i * 3 + c] - frame[i * 3 + c]) for c in range(3)) > 2]
            singles, k = [], 0
            while k < len(changed):
                # Runs of neighbouring lamps in one colour go out as a range update.
                j = k
                col = frame[changed[k] * 3:changed[k] * 3 + 3]
                while j + 1 < len(changed) and changed[j + 1] == changed[j] + 1 and frame[changed[j + 1] * 3:changed[j + 1] * 3 + 3] == col:
                    j += 1
                if j - k >= 3:
                    reports.append(('range', changed[k], changed[j], col))
                else:
                    singles.extend(changed[k:j + 1])
                k = j + 1
            for s in range(0, len(singles), self.slots):
                reports.append(('multi', singles[s:s + self.slots]))
            sent = changed
        for idx, r in enumerate(reports):
            final = idx == len(reports) - 1
            buf = self._range(r[1], r[2], r[3], final) if r[0] == 'range' else self._multi(r[1], frame, final)
            set_feature(self.fd, buf)
        # Remember what the lamps really show: skipped tiny steps add up and go out later.
        if last is None:
            self.last = bytearray(frame)
        else:
            for i in sent:
                last[i * 3:i * 3 + 3] = frame[i * 3:i * 3 + 3]
        return len(reports)


class Vendor:
    """64-byte vendor channel (usage page 0xFF00) next to an ASUS LampArray interface."""

    def __init__(self, info, report_id):
        self.info = info
        self.rid = report_id
        self.fd = os.open(info['path'], os.O_RDWR | os.O_NONBLOCK)

    def close(self):
        try:
            os.close(self.fd)
        except OSError:
            pass

    def _drain(self):
        while select.select([self.fd], [], [], 0)[0]:
            try:
                if not os.read(self.fd, 64):
                    break
            except BlockingIOError:
                break

    def write(self, payload):
        # With a report id the payload starts with it; without one hidraw wants a leading 0x00.
        data = bytes(payload)[:64].ljust(64, b'\0')
        os.write(self.fd, data if self.rid else b'\0' + data)

    def ask(self, payload, prefix, timeout=0.4):
        self._drain()
        self.write(payload)
        end = time.monotonic() + timeout
        while True:
            left = end - time.monotonic()
            if left <= 0 or not select.select([self.fd], [], [], left)[0]:
                return None
            try:
                r = os.read(self.fd, 64)
            except BlockingIOError:
                continue
            if r.startswith(prefix) or (self.rid and r[:2] == bytes([self.rid, 0xFF])):
                return r


def vendor_interfaces(info, infos):
    """ASUS sibling interfaces: (wired effect channel without report id, receiver channel with id 2)."""
    plain = rid2 = None
    for other in infos:
        if other['usb'] != info['usb'] or other['node'] == info['node']:
            continue
        d = other['desc']
        if (0xFF00, 1) not in d['apps']:
            continue
        out = d['sizes']['out']
        if out.get(0) == 64 and plain is None:
            plain = other
        elif out.get(2) == 64 and rid2 is None:
            rid2 = other
    return plain, rid2


# --------------------------------------------------------------------------- helper


class Helper:
    def __init__(self, cache_path):
        self.cache_path = cache_path
        self.cache = {}
        if cache_path:
            try:
                with open(cache_path, encoding='utf-8') as f:
                    self.cache = json.load(f)
            except (OSError, ValueError):
                self.cache = {}
        self.nodes = {}  # hidraw name -> Node
        self.vendor = {}  # hidraw name of LampArray node -> (Vendor|None, receiver Vendor|None)
        self.firmware = {}
        self.hw_volatile = set()  # groups whose firmware effect Lumen replaced until replug
        self.failed = {}  # hidraw name -> monotonic time of the last failed open
        self.signature = None
        self.active = False  # client wants Lumen to drive the lamps
        self.last_msg = time.monotonic()
        self.next_scan = 0.0
        self.infos = []
        self.key_nodes = {}  # hidraw name -> [fd, key fields, {report id: pressed set}]
        self.want_keys = False
        self.want_sys = False
        self.next_sys = 0.0
        self.cpu_prev = None
        self.temp_path = None
        self.next_stats = 0.0
        self.stat_frames = {}
        self.audio = None  # parec process for the audio effects
        self.audio_buf = b''
        self.audio_next = 0.0

    # ---- discovery

    def scan(self, force=False):
        try:
            names = sorted(n for n in os.listdir(SYS_HIDRAW) if n.startswith('hidraw'))
        except OSError:
            names = []
        sig = tuple((n, read_text(os.path.join(SYS_HIDRAW, n, 'device', 'uevent'))) for n in names)
        if sig == self.signature and not force:
            return False
        self.signature = sig
        infos = [node_info(n) for n in names]
        self.infos = infos
        present = {i['node'] for i in infos}
        for name in list(self.nodes):
            if name not in present:
                self._drop(name)
        now = time.monotonic()
        for info in infos:
            if (0x59, 0x01) not in info['desc']['apps'] or info['node'] in self.nodes:
                continue
            if now - self.failed.get(info['node'], -99) < 10 and not force:
                continue
            try:
                node = Node(info, self.cache)
            except (OSError, struct.error, ValueError) as e:  # short replies raise struct.error
                self.failed[info['node']] = now
                self.signature = None  # retry on a later scan
                log('cannot open', info['path'], e)
                continue
            self.nodes[info['node']] = node
            plain, rid2 = (None, None)
            if info['vid'] == ASUS_VID:
                plain, rid2 = vendor_interfaces(info, infos)
            self.vendor[info['node']] = (self._open_vendor(plain, 0) if plain and not is_wireless(info) else None,
                                         self._open_vendor(rid2, 2) if rid2 and is_wireless(info) else None)
            self._read_firmware(info['node'], is_wireless(info))
            # A node that (re)appears shows its own effect unless a Lumen effect is running.
            try:
                if not self.active:
                    node.control(True)
            except OSError as e:
                log('control failed', info['path'], e)
        # Cable plugged in while Lumen drove the receiver (or the other way round): the path
        # no longer used gets its own effect back.
        for nodes in self.groups().values():
            for node in nodes[1:]:
                if node.host:
                    try:
                        node.control(True)
                    except OSError as e:
                        log('control failed', node.info['path'], e)
        self._save_cache()
        if self.want_keys:
            self._open_keys()
        return True

    # ---- key presses and system load (only while the client asks for them)

    def watch(self, keys, sys_load):
        self.want_sys = bool(sys_load)
        self.want_keys = bool(keys)
        if self.want_keys:
            self._open_keys()
        else:
            for name in list(self.key_nodes):
                self._close_keys(name)

    def _open_keys(self):
        """Keyboard input interfaces of the lighting devices. hidraw readers get a copy of each
        report; typing keeps working normally. Used only to light the pressed key."""
        usbs = {n.info['usb'] for n in self.nodes.values()}
        present = set()
        for info in self.infos:
            if not info['desc']['keys'] or info['usb'] not in usbs:
                continue
            present.add(info['node'])
            if info['node'] in self.key_nodes:
                continue
            try:
                fd = os.open(info['path'], os.O_RDONLY | os.O_NONBLOCK)
            except OSError as e:
                log('key input unavailable', info['path'], e)
                continue
            self.key_nodes[info['node']] = [fd, info['desc']['keys'], {}]
        for name in list(self.key_nodes):
            if name not in present:
                self._close_keys(name)

    def _close_keys(self, name):
        entry = self.key_nodes.pop(name, None)
        if entry:
            try:
                os.close(entry[0])
            except OSError:
                pass

    def _read_keys(self, name):
        entry = self.key_nodes.get(name)
        if not entry:
            return
        pressed = []
        while True:
            try:
                data = os.read(entry[0], 64)
            except BlockingIOError:
                break
            except OSError:
                self._close_keys(name)
                break
            if not data:
                break
            rid = data[0] if entry[1][0]['rid'] else 0
            fields = [f for f in entry[1] if f['rid'] == rid]
            if not fields:
                continue
            # Boot and NKRO reports are tracked separately (a keyboard may send either).
            down = decode_keys(fields, data)
            pressed.extend(sorted(down - entry[2].get(rid, set())))
            entry[2][rid] = down
        if pressed:
            send({'event': 'keys', 'keys': pressed})

    def _sys_tick(self, now):
        if not self.want_sys or now < self.next_sys:
            return
        self.next_sys = now + 1.0
        cpu = None
        try:
            with open('/proc/stat') as f:
                vals = [int(x) for x in f.readline().split()[1:]]
            idle, total = vals[3] + (vals[4] if len(vals) > 4 else 0), sum(vals)
            if self.cpu_prev:
                dt = total - self.cpu_prev[1]
                cpu = round(1 - (idle - self.cpu_prev[0]) / dt, 3) if dt > 0 else None
            self.cpu_prev = (idle, total)
        except (OSError, ValueError, IndexError):
            pass
        if self.temp_path is None:
            self.temp_path = ''
            for d in sorted(os.listdir('/sys/class/hwmon')) if os.path.isdir('/sys/class/hwmon') else []:
                base = os.path.join('/sys/class/hwmon', d)
                if read_text(os.path.join(base, 'name')).strip() in ('k10temp', 'coretemp', 'zenpower', 'cpu_thermal', 'acpitz'):
                    self.temp_path = os.path.join(base, 'temp1_input')
                    break
        temp = None
        if self.temp_path:
            try:
                temp = int(read_text(self.temp_path).strip()) / 1000
            except ValueError:
                pass
        send({'event': 'sys', 'cpu': cpu, 'temp': temp})

    def _stats_tick(self, now):
        if now < self.next_stats:
            return
        self.next_stats = now + 2.0
        fps = {}
        for node in self.nodes.values():
            if node.host:
                prev = self.stat_frames.get(node.info['node'], node.stats[0])
                fps[node.group] = round((node.stats[0] - prev) / 2.0, 1)
            self.stat_frames[node.info['node']] = node.stats[0]
        if fps:
            send({'event': 'stats', 'fps': fps})

    # ---- audio for the music effects (parec, read-only: no routing is changed)

    @staticmethod
    def audio_apps():
        """Apps playing sound right now (PulseAudio/PipeWire sink inputs)."""
        try:
            out = subprocess.run(['pactl', '-f', 'json', 'list', 'sink-inputs'], capture_output=True, timeout=3, check=False).stdout
            items = json.loads(out or b'[]')
        except (OSError, ValueError, subprocess.SubprocessError):
            return []
        apps = []
        for it in items:
            props = it.get('properties') or {}
            name = props.get('application.name') or props.get('application.process.binary') or 'App'
            if props.get('application.process.id') == str(os.getpid()):
                continue
            apps.append({'index': it.get('index'), 'app': name, 'title': props.get('media.name') or '', 'binary': props.get('application.process.binary') or ''})
        return apps

    def audio_start(self, source, app=None):
        """source: 'pc' (everything that plays), 'app' (one app, by binary name or index), 'mic'."""
        self.audio_stop()
        if source not in ('pc', 'app', 'mic'):
            return {}
        args = ['parec', '--raw', '--format=s16le', '--rate=%d' % AUDIO_RATE, '--channels=1', '--latency-msec=20', '--client-name=Lumen Licht']
        if source == 'pc':
            args.append('--device=@DEFAULT_MONITOR@')
        elif source == 'mic':
            args.append('--device=@DEFAULT_SOURCE@')
        else:
            match = [a for a in self.audio_apps() if app is not None and (str(a['index']) == str(app) or a['binary'] == app or a['app'] == app)]
            if not match:
                raise ValueError('Diese App spielt gerade nichts ab.')
            args.append('--monitor-stream=%d' % match[0]['index'])
        try:
            self.audio = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        except OSError as e:
            raise ValueError('parec fehlt (Paket pulseaudio-utils).') from e
        os.set_blocking(self.audio.stdout.fileno(), False)
        self.audio_buf = b''
        return {'rate': AUDIO_RATE}

    def audio_stop(self):
        p, self.audio = self.audio, None
        if p:
            try:
                p.terminate()
                p.wait(timeout=1)
            except (OSError, subprocess.SubprocessError):
                p.kill()

    def _read_audio(self):
        p = self.audio
        try:
            data = os.read(p.stdout.fileno(), 1 << 16)
        except BlockingIOError:
            return
        except OSError:
            data = b''
        if not data:
            self.audio_stop()
            send({'event': 'audio', 'error': 'Die Audio-Quelle ist weg (App beendet?).'})
            return
        self.audio_buf += data
        now = time.monotonic()
        # ~40 chunks per second; the client keeps the last samples for its FFT.
        if now >= self.audio_next:
            self.audio_next = now + 0.025
            pcm, self.audio_buf = self.audio_buf[-AUDIO_RATE // 5 * 2:], b''
            send({'event': 'audio', 'pcm': base64.b64encode(pcm[len(pcm) % 2:]).decode()})

    def _open_vendor(self, info, rid):
        try:
            return Vendor(info, rid)
        except OSError as e:
            log('vendor channel unavailable', info['path'], e)
            return None

    def _read_firmware(self, name, wireless):
        plain, rx = self.vendor.get(name, (None, None))
        try:
            if plain:
                r = plain.ask([0x12, 0x00], bytes([0x12, 0x00]))
                if r and len(r) > 6:
                    self.firmware[name] = '%02X.%02X.%02X' % (r[6], r[5], r[4])
            elif rx and wireless:
                # The receiver answers with its own version, then the keyboard's (bytes 12..14).
                r = rx.ask([0x02, 0x12, 0x00], bytes([0x02, 0x12, 0x00]))
                if r and len(r) > 14 and any(r[12:15]):
                    self.firmware[name] = '%02X.%02X.%02X' % (r[14], r[13], r[12])
        except OSError:
            pass

    def _drop(self, name):
        node = self.nodes.pop(name, None)
        if node:
            node.close()
            # Gone on every path (unplugged): the firmware reboots into its saved effect.
            if not any(n.group == node.group for n in self.nodes.values()):
                self.hw_volatile.discard(node.group)
        for v in self.vendor.pop(name, (None, None)):
            if v:
                v.close()
        self.firmware.pop(name, None)

    def _save_cache(self):
        if not self.cache.pop('dirty', False) or not self.cache_path:
            return
        try:
            tmp = self.cache_path + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(self.cache, f)
            os.replace(tmp, self.cache_path)
        except OSError as e:
            log('cache not saved', e)

    def groups(self):
        """Logical devices: one per keyboard, preferring the cable over the receiver."""
        out = {}
        for node in self.nodes.values():
            out.setdefault(node.group, []).append(node)
        for nodes in out.values():
            nodes.sort(key=lambda n: (is_wireless(n.info), n.info['node']))
        return out

    def describe(self):
        devices = []
        for gid, nodes in sorted(self.groups().items()):
            n = nodes[0]
            vendor = any(self.vendor.get(n.info['node'], (None, None)))
            devices.append({
                'id': gid,
                'name': n.info['name'],
                'connection': 'funk' if is_wireless(n.info) else 'kabel',
                'vid': n.info['vid'],
                'pid': n.info['pid'],
                'node': n.info['path'],
                'paths': len(nodes),
                'firmware': self.firmware.get(n.info['node']),
                'lampCount': n.count,
                'width': n.width,
                'height': n.height,
                'depth': n.depth,
                'kind': n.kind,
                'minUpdateUs': int(n.min_s * 1e6),
                # [x, y, z, HID keycode or 0, purposes] per lamp, positions in micrometres.
                'lamps': n.lamps,
                'hardwareEffects': vendor,
                'host': any(x.host for x in nodes),
                'hwVolatile': gid in self.hw_volatile,
            })
        return devices

    def emit_devices(self):
        send({'event': 'devices', 'devices': self.describe(), 'active': self.active})

    # ---- lamps

    def _fail(self, node, e):
        if e.errno in GONE:
            log('device gone', node.info['path'], e)
            self._drop(node.info['node'])
            self.signature = None  # rescan next tick
            self.next_scan = 0.0
        else:
            log('write failed', node.info['path'], e)

    def _unlock_receiver(self, node):
        """ASUS Omni receiver: LampArray needs the receiver's host-lighting switch (as in OpenRGB)."""
        rx = self.vendor.get(node.info['node'], (None, None))[1]
        if node.unlocked or not rx:
            return
        node.unlocked = True
        try:
            r = rx.ask([0x02, 0x12, 0x16], bytes([0x02, 0x12]))
            if r and len(r) > 5 and r[5] != 1:
                rx.ask([0x02, 0x73, 0x00, 0x00, 0x00, 0x01], bytes([0x02, 0x73]))
        except OSError as e:
            log('receiver unlock failed', e)

    def set_frames(self, frames):
        groups = self.groups()
        self.active = True
        for gid, hexrgb in frames.items():
            nodes = groups.get(gid)
            if not nodes or not isinstance(hexrgb, str):
                continue
            try:
                frame = bytes.fromhex(hexrgb)
            except ValueError:
                continue
            nodes[0].pending = frame

    def flush(self, now):
        for node in list(self.nodes.values()):
            if node.pending is None or now < node.next_ok:
                continue
            frame, node.pending = node.pending, None
            if is_wireless(node.info):
                self._unlock_receiver(node)
            took_over = not node.host
            try:
                t = time.monotonic()
                reports = node.write_frame(frame)
                if took_over:
                    self.emit_devices()
                if reports:
                    node.next_ok = now + node.min_s
                    node.stats[0] += 1
                    node.stats[1] += reports
                    node.stats[2] += time.monotonic() - t
            except OSError as e:
                self._fail(node, e)

    def restore(self, gid=None):
        """Autonomous mode on every LampArray node (cable and receiver): the firmware effect returns."""
        if gid is None:
            self.active = False
        states = {}
        for node in list(self.nodes.values()):
            if gid is not None and node.group != gid:
                continue
            node.pending = None
            try:
                node.control(True)
                states[node.info['path']] = node.read_autonomous()
            except OSError as e:
                states[node.info['path']] = None
                self._fail(node, e)
        return states

    def next_due(self):
        due = [n.next_ok for n in self.nodes.values() if n.pending is not None]
        return min(due) if due else None

    # ---- ASUS hardware effects (wired vendor channel)

    def _vendor_for(self, gid):
        """Effect channel of the active path: cable (no report id) or receiver (report id 2)."""
        nodes = self.groups().get(gid, [])
        if nodes:
            plain, rx = self.vendor.get(nodes[0].info['node'], (None, None))
            if plain or rx:
                return nodes[0], plain or rx
        raise ValueError('Dieses Gerät hat keine Tastatur-eigenen Effekte.')

    @staticmethod
    def _vendor_send(v, payload):
        data = ([v.rid] if v.rid else []) + list(payload)
        if v.rid:
            r = v.ask(data, bytes([v.rid]) + bytes(payload[:1]), timeout=0.3)
            if r and r[1:3] == bytes([0xFF, 0xAA]):
                raise ValueError('Der Funk-Empfänger hat den Befehl abgelehnt.')
        else:
            v.write(data)

    def hw_effect(self, msg):
        node, v = self._vendor_for(msg.get('id'))
        mode = int(msg.get('mode', 0)) & 0xFF
        speed = max(0, min(255, int(msg.get('speed', 30))))
        bri = max(0, min(100, int(msg.get('brightness', 100))))
        bri = min((0, 25, 50, 75, 100), key=lambda x: abs(x - bri))
        cm = int(msg.get('colorMode', 0)) & 0xFF
        direction = int(msg.get('direction', 0)) & 0xFF

        def rgb(c):
            return [max(0, min(255, int(x))) for x in (list(c) + [0, 0, 0])[:3]]

        colors = [rgb(c) for c in (msg.get('colors') or [[255, 255, 255]])][:7]
        bg = rgb(msg.get('background') or [0, 0, 0])
        # The firmware effect has to be visible: hand the lamps back first.
        for n in self.groups().get(msg.get('id'), []):
            n.pending = None
            n.control(True)
        if mode in ASUS_WAVE_MODES:
            n = len(colors)
            stop = lambda i: min(100, 100 * (i + 1) // n)
            p1 = bytearray(64)
            p1[0:9] = bytes([0x51, 0x2C, mode, 0x02, speed, bri, cm, direction, 0x02])
            p1[9] = n
            for i in range(min(2, n)):
                p1[10 + i * 4] = stop(i)
                p1[11 + i * 4:14 + i * 4] = bytes(colors[i])
            p2 = bytearray(64)
            p2[0:4] = bytes([0x51, 0x2C, mode, 0x01])
            for i in range(2, min(6, n)):
                o = 4 + (i - 2) * 4
                p2[o] = stop(i)
                p2[o + 1:o + 4] = bytes(colors[i])
            p3 = bytearray(64)
            p3[0:4] = bytes([0x51, 0x2C, mode, 0x00])
            if n > 6:
                p3[4] = stop(6)
                p3[5:8] = bytes(colors[6])
            packets = [p1, p2, p3]
        else:
            c1 = colors[0]
            c2 = colors[1] if len(colors) > 1 else c1
            packets = [bytes([0x51, 0x2C, mode, 0x00, speed, bri, cm, direction, 0x02] + c1 + c2 + bg)]
        for p in packets:
            self._vendor_send(v, p)
            time.sleep(0.02)
        self.hw_volatile.add(node.group)
        return {'volatile': True}

    def save_flash(self, msg):
        if msg.get('confirm') is not True:
            raise ValueError('Speichern nur mit Bestätigung.')
        _node, v = self._vendor_for(msg.get('id'))
        self._vendor_send(v, ASUS_SAVE_FLASH)
        self.hw_volatile.discard(msg.get('id'))
        return {'saved': True}

    # ---- protocol

    def handle(self, msg):
        cmd = msg.get('cmd')
        if cmd == 'frames':
            self.set_frames(msg.get('frames') or {})
            return None
        if cmd == 'ping':
            return None
        if cmd == 'watch':
            self.watch(msg.get('keys'), msg.get('sys'))
            return {}
        if cmd == 'list':
            if msg.get('rescan'):
                self.scan(force=True)
            return {'devices': self.describe(), 'active': self.active}
        if cmd == 'restore':
            states = self.restore(msg.get('id'))
            self.emit_devices()
            return {'autonomous': states}
        if cmd == 'status':
            out, stats = {}, {}
            for node in self.nodes.values():
                path = node.info['path']
                try:
                    out[path] = node.read_autonomous()
                except OSError:
                    out[path] = None
                frames, reports, secs = node.stats
                stats[path] = {'host': node.host, 'frames': frames, 'reports': reports, 'msPerFrame': round(secs * 1000 / frames, 2) if frames else None}
            return {'autonomous': out, 'nodes': stats, 'active': self.active, 'hwVolatile': sorted(self.hw_volatile)}
        if cmd == 'hw_effect':
            r = self.hw_effect(msg)
            self.active = False
            self.emit_devices()
            return r
        if cmd == 'save_flash':
            r = self.save_flash(msg)
            self.emit_devices()
            return r
        if cmd == 'audio':
            return self.audio_start(msg.get('source'), msg.get('app'))
        if cmd == 'audio_apps':
            return {'apps': self.audio_apps()}
        if cmd == 'hw_seen':
            # The user re-plugged/power-cycled the keyboard: its own effect is back.
            self.hw_volatile.discard(msg.get('id'))
            self.emit_devices()
            return {}
        raise ValueError('unknown command %r' % cmd)

    def run(self):
        stdin = sys.stdin.fileno()
        buf = b''
        self.scan(force=True)
        self.emit_devices()
        while True:
            now = time.monotonic()
            if now >= self.next_scan:
                self.next_scan = now + RESCAN_S
                if self.scan():
                    self.emit_devices()
            if self.active and now - self.last_msg > WATCHDOG_S:
                log('no word from Lumen for %.0f s, restoring' % WATCHDOG_S)
                self.restore()
                self.emit_devices()
            self._sys_tick(now)
            self._stats_tick(now)
            due = self.next_due()
            timeout = min(self.next_scan, now + 0.5, due if due is not None else now + 1) - now
            key_fds = {e[0]: name for name, e in self.key_nodes.items()}
            audio_fd = self.audio.stdout.fileno() if self.audio else None
            ready = select.select([stdin, *key_fds, *([audio_fd] if audio_fd is not None else [])], [], [], max(0.0, timeout))[0]
            for fd in ready:
                if fd in key_fds:
                    self._read_keys(key_fds[fd])
                elif fd == audio_fd and self.audio:
                    self._read_audio()
            if stdin in ready:
                chunk = os.read(stdin, 1 << 16)
                if not chunk:
                    return  # EOF: Lumen is gone
                self.last_msg = time.monotonic()
                buf += chunk
                *lines, buf = buf.split(b'\n')
                for line in lines:
                    if not line.strip():
                        continue
                    msg = {}
                    try:
                        msg = json.loads(line)
                        reply = self.handle(msg)
                        if reply is not None and 'req' in msg:
                            send(dict(reply, re=msg['req'], ok=True))
                    except Exception as e:  # one bad command must not kill the lamps' safety net
                        if 'req' in msg:
                            send({'re': msg['req'], 'ok': False, 'error': str(e)})
                        else:
                            log('command failed', e)
            self.flush(time.monotonic())

    def shutdown(self):
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(sig, signal.SIG_IGN)  # a second signal must not cut the restore short
        self.watch(False, False)
        self.audio_stop()
        try:
            log('exit: lamps handed back to firmware', sorted(self.restore()))
        finally:
            for name in list(self.nodes):
                self._drop(name)


def _raise_exit(signum, _frame):
    raise SystemExit(128 + signum)


def main():
    cache = None
    args = sys.argv[1:]
    if '--cache' in args and args.index('--cache') + 1 < len(args):
        cache = args[args.index('--cache') + 1]
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, _raise_exit)
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    helper = Helper(cache)
    try:
        helper.run()
    finally:
        # Every exit path (EOF, signal, crash) hands the lamps back to the firmware.
        helper.shutdown()


if __name__ == '__main__':
    main()
