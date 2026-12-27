import re, sys
src, out = sys.argv[1], sys.argv[2]
GROUPS = {
 'Smileys & Emotion': ('smileys','Smileys'),
 'People & Body': ('people','Menschen'),
 'Animals & Nature': ('nature','Tiere & Natur'),
 'Food & Drink': ('food','Essen'),
 'Activities': ('activities','Aktivitäten'),
 'Travel & Places': ('travel','Reisen'),
 'Objects': ('objects','Objekte'),
 'Symbols': ('symbols','Symbole'),
 'Flags': ('flags','Flaggen'),
}
ORDER = ['smileys','people','nature','food','activities','travel','objects','symbols','flags']
# word-level EN -> DE dictionary (applied to every emoji name)
WORDS = {
 'face':'gesicht','smiling':'lächeln lachen','smile':'lächeln','grinning':'grinsen','laughing':'lachen','tears':'tränen','joy':'freude',
 'heart':'herz liebe','hearts':'herzen liebe','eyes':'augen','eye':'auge','kiss':'kuss','kissing':'küssen','winking':'zwinkern','wink':'zwinkern',
 'crying':'weinen','sad':'traurig','angry':'wütend sauer','pouting':'schmollen','tongue':'zunge','sweat':'schweiß','thinking':'denken nachdenken',
 'sleeping':'schlafen','sleepy':'müde','tired':'müde','worried':'besorgt','fearful':'ängstlich angst','screaming':'schreien','fear':'angst',
 'hand':'hand','hands':'hände','raised':'erhoben','thumbs':'daumen','up':'hoch','down':'runter','fist':'faust','waving':'winken','clapping':'klatschen',
 'folded':'gefaltet','pointing':'zeigen','finger':'finger','index':'zeigefinger','victory':'sieg','ok':'okay','writing':'schreiben','muscle':'muskel',
 'flexed':'angespannt','biceps':'bizeps stark','person':'person','man':'mann','woman':'frau','boy':'junge','girl':'mädchen','baby':'baby','child':'kind',
 'old':'alt','family':'familie','couple':'paar','people':'leute menschen','dog':'hund','cat':'katze','mouse':'maus','rabbit':'hase','fox':'fuchs',
 'bear':'bär','panda':'panda','tiger':'tiger','lion':'löwe','cow':'kuh','pig':'schwein','frog':'frosch','monkey':'affe','chicken':'huhn','bird':'vogel',
 'penguin':'pinguin','fish':'fisch','whale':'wal','dolphin':'delfin','horse':'pferd','unicorn':'einhorn','bee':'biene','bug':'käfer','butterfly':'schmetterling',
 'snake':'schlange','turtle':'schildkröte','octopus':'krake','spider':'spinne','dragon':'drache','tree':'baum','flower':'blume','rose':'rose','leaf':'blatt',
 'leaves':'blätter','plant':'pflanze','sun':'sonne','moon':'mond','star':'stern','stars':'sterne','cloud':'wolke','rain':'regen','snow':'schnee',
 'snowflake':'schneeflocke','fire':'feuer','water':'wasser','wave':'welle','lightning':'blitz','rainbow':'regenbogen','earth':'erde','globe':'globus welt',
 'apple':'apfel','banana':'banane','grapes':'trauben','strawberry':'erdbeere','cherries':'kirschen','lemon':'zitrone','peach':'pfirsich','pear':'birne',
 'watermelon':'wassermelone','melon':'melone','pineapple':'ananas','tomato':'tomate','carrot':'karotte möhre','corn':'mais','potato':'kartoffel',
 'bread':'brot','cheese':'käse','meat':'fleisch','egg':'ei','pizza':'pizza','hamburger':'burger','fries':'pommes','sandwich':'sandwich','cake':'kuchen torte',
 'cookie':'keks','chocolate':'schokolade','candy':'süßigkeit bonbon','ice':'eis','cream':'sahne','coffee':'kaffee','hot':'heiß','tea':'tee','beer':'bier',
 'wine':'wein','glass':'glas','cup':'tasse becher','milk':'milch','soup':'suppe','rice':'reis','salad':'salat','ball':'ball','soccer':'fußball',
 'basketball':'basketball','football':'football','tennis':'tennis','game':'spiel','video':'video','trophy':'pokal trophäe','medal':'medaille',
 'car':'auto','bus':'bus','train':'zug','airplane':'flugzeug','rocket':'rakete','ship':'schiff','boat':'boot','bicycle':'fahrrad','house':'haus',
 'building':'gebäude','mountain':'berg','beach':'strand','city':'stadt','night':'nacht','clock':'uhr','watch':'armbanduhr','phone':'telefon handy',
 'mobile':'handy','computer':'computer','laptop':'laptop','keyboard':'tastatur','book':'buch','books':'bücher','pen':'stift','pencil':'bleistift',
 'money':'geld','bag':'tasche','gift':'geschenk','key':'schlüssel','lock':'schloss','locked':'verschlossen','light':'licht','bulb':'birne','music':'musik',
 'musical':'musik','note':'note','notes':'noten','bell':'glocke','camera':'kamera','tv':'fernseher','television':'fernseher','hammer':'hammer',
 'wrench':'schraubenschlüssel','gear':'zahnrad','magnifying':'lupe','mail':'post','envelope':'briefumschlag','calendar':'kalender','chart':'diagramm',
 'red':'rot','orange':'orange','yellow':'gelb','green':'grün','blue':'blau','purple':'lila violett','brown':'braun','black':'schwarz','white':'weiß',
 'pink':'rosa pink','grey':'grau','gray':'grau','circle':'kreis','square':'quadrat','triangle':'dreieck','check':'haken','mark':'zeichen','cross':'kreuz',
 'question':'frage','exclamation':'ausrufezeichen','warning':'warnung','prohibited':'verboten','arrow':'pfeil','left':'links','right':'rechts',
 'flag':'flagge fahne','party':'party feier','popper':'konfetti','balloon':'ballon','christmas':'weihnachten','birthday':'geburtstag','skull':'schädel totenkopf',
 'ghost':'geist','alien':'alien','robot':'roboter','poo':'kacke','clown':'clown','devil':'teufel','angel':'engel','halo':'heiligenschein','crown':'krone',
 'ring':'ring','gem':'edelstein','diamond':'diamant','sparkles':'funkeln glitzer','collision':'knall','zzz':'schlafen','hundred':'hundert',
 'points':'punkte','speech':'sprechblase','balloon.':'','thought':'gedanke','shushing':'pssst','zipper':'reißverschluss','mouth':'mund','nose':'nase',
 'ear':'ohr','brain':'gehirn','tooth':'zahn','bone':'knochen','foot':'fuß','leg':'bein','sunglasses':'sonnenbrille','nerd':'nerd streber','cowboy':'cowboy',
 'hat':'hut','cold':'kalt','freezing':'frieren','vomiting':'kotzen','sick':'krank','mask':'maske','medical':'medizinisch','money-mouth':'geld',
 'hugging':'umarmen','exploding':'explodierend','head':'kopf','partying':'feiern','pleading':'bittend','upside-down':'kopfüber','relieved':'erleichtert',
 'neutral':'neutral','expressionless':'ausdruckslos','unamused':'genervt','rolling':'augenrollen','grimacing':'grimasse','lying':'lügen','confused':'verwirrt',
 'astonished':'erstaunt','flushed':'rot werden','disappointed':'enttäuscht','persevering':'durchhalten','loudly':'laut','anxious':'ängstlich',
 'yawning':'gähnen','steam':'dampf','nose.':'','symbols':'symbole','horns':'hörner','dizzy':'schwindelig','sneezing':'niesen','drooling':'sabbern',
 'smirking':'grinsen','salute':'salutieren','melting':'schmelzen','spiral':'spirale','new':'neu','free':'gratis','cool':'cool','sos':'notruf',
 'house.':'','chart.':'','world':'welt','map':'karte','tent':'zelt','umbrella':'regenschirm','snowman':'schneemann','pumpkin':'kürbis',
 'jack-o-lantern':'kürbis halloween','clinking':'anstoßen prost','bottle':'flasche','fork':'gabel','knife':'messer','spoon':'löffel','plate':'teller',
 'trash':'müll','box':'box kiste','door':'tür','bed':'bett','toilet':'toilette klo','shower':'dusche','bathtub':'badewanne','pill':'pille tablette',
 'syringe':'spritze','gun':'pistole','bomb':'bombe','sword':'schwert','shield':'schild','bow':'bogen','pick':'spitzhacke','axe':'axt','crossed':'gekreuzt',
 'swords':'schwerter','dagger':'dolch','tools':'werkzeug','link':'link','paperclip':'büroklammer','scissors':'schere','pushpin':'pinnnadel','memo':'notiz',
 'clipboard':'klemmbrett','folder':'ordner','file':'datei','page':'seite','newspaper':'zeitung','label':'etikett','bookmark':'lesezeichen','loudspeaker':'lautsprecher',
 'megaphone':'megafon','speaker':'lautsprecher','muted':'stumm','microphone':'mikrofon','headphone':'kopfhörer','guitar':'gitarre','piano':'klavier',
 'drum':'trommel','dice':'würfel','die':'würfel','joystick':'joystick','puzzle':'puzzle','chess':'schach','pawn':'bauer','target':'ziel','dart':'dartpfeil',
 'bowling':'bowling','skis':'ski','sled':'schlitten','swimming':'schwimmen','running':'rennen laufen','walking':'gehen','dancing':'tanzen','dancer':'tänzer',
 'climbing':'klettern','surfing':'surfen','biking':'radfahren','lifting':'heben','weights':'gewichte','cartwheel':'rad schlagen','juggling':'jonglieren',
 'meditation':'meditation','lotus':'lotus','position':'haltung','bath':'bad','frowning':'stirnrunzeln','slightly':'leicht','big':'groß','open':'offen',
 'closed':'geschlossen','squinting':'zusammengekniffen','star-struck':'begeistert','grimace':'grimasse','zany':'verrückt','shocked':'schockiert','hushed':'still',
 'peeking':'gucken','wings':'flügel','money-bag':'geldsack','dollar':'dollar','euro':'euro','banknote':'geldschein','coin':'münze','credit':'kredit','card':'karte',
 'shopping':'einkaufen','cart':'wagen','japanese':'japanisch','entering':'eintreten','owl':'eule','duck':'ente','eagle':'adler','wolf':'wolf','sheep':'schaf',
 'goat':'ziege','camel':'kamel','elephant':'elefant','giraffe':'giraffe','zebra':'zebra','deer':'hirsch','hedgehog':'igel','bat':'fledermaus','squirrel':'eichhörnchen',
 'crab':'krabbe','shrimp':'garnele','shark':'hai','snail':'schnecke','ant':'ameise','mosquito':'mücke','cactus':'kaktus','palm':'palme','mushroom':'pilz',
 'clover':'kleeblatt','four':'vier','seedling':'keimling','herb':'kraut','evergreen':'nadelbaum tanne','deciduous':'laubbaum','tulip':'tulpe','sunflower':'sonnenblume',
 'blossom':'blüte','cherry':'kirsche','hibiscus':'hibiskus','bouquet':'blumenstrauß','volcano':'vulkan','desert':'wüste','island':'insel','stadium':'stadion',
 'castle':'burg schloss','church':'kirche','hospital':'krankenhaus','school':'schule','bank':'bank','hotel':'hotel','factory':'fabrik','police':'polizei',
 'ambulance':'krankenwagen','fire.':'','engine':'motor','truck':'lkw','taxi':'taxi','motorcycle':'motorrad','scooter':'roller','helicopter':'hubschrauber',
 'satellite':'satellit','flying':'fliegend','saucer':'untertasse ufo','hourglass':'sanduhr','alarm':'wecker','stopwatch':'stoppuhr','thermometer':'thermometer',
 'droplet':'tropfen','comet':'komet','tornado':'tornado','fog':'nebel','wind':'wind','dash':'sausen','sparkle':'funkeln','tada':'konfetti','confetti':'konfetti',
 'fireworks':'feuerwerk','sparkler':'wunderkerze','ticket':'ticket','performing':'darstellend','arts':'kunst','art':'kunst','palette':'palette','thread':'faden',
 'yarn':'wolle','glasses':'brille','goggles':'schutzbrille','necktie':'krawatte','shirt':'hemd','jeans':'jeans','dress':'kleid','shoe':'schuh','boot':'stiefel',
 'crystal':'kristall','magic':'magie','wand':'zauberstab','candle':'kerze','flashlight':'taschenlampe','battery':'batterie','plug':'stecker','electric':'elektrisch',
 'printer':'drucker','desktop':'desktop','floppy':'diskette','disk':'diskette','dvd':'dvd','film':'film','movie':'film','clapper':'filmklappe','satellite.':'',
 'antenna':'antenne','radio':'radio','vibration':'vibration','mode':'modus','off':'aus','on':'an','repeat':'wiederholen','shuffle':'zufall','play':'abspielen',
 'pause':'pause','stop':'stopp','record':'aufnehmen','eject':'auswerfen','fast':'schnell','plus':'plus','minus':'minus','multiply':'mal','divide':'geteilt',
 'infinity':'unendlich','heavy':'schwer','dollar.':'','copyright':'copyright','registered':'eingetragen','trade':'handel','information':'info','id':'id',
 'button':'taste','keycap':'taste','number':'nummer','top':'oben','soon':'bald','back':'zurück','end':'ende','peace':'frieden','yin':'yin','yang':'yang',
 'atom':'atom','recycling':'recycling','fleur-de-lis':'lilie','trident':'dreizack','name':'name','badge':'abzeichen','beginner':'anfänger','hollow':'hohl',
 'sign':'zeichen','no':'nein verboten','entry':'eintritt','smoking':'rauchen','litter':'müll','children':'kinder','crossing':'kreuzung','radioactive':'radioaktiv',
 'biohazard':'biogefährdung','vibe':'vibe','love':'liebe','letter':'brief','broken':'gebrochen','beating':'schlagend','growing':'wachsend','revolving':'kreisend',
 'two':'zwei','three':'drei','one':'eins','ten':'zehn','zero':'null','five':'fünf','six':'sechs','seven':'sieben','eight':'acht','nine':'neun','wavy':'wellig',
 'nauseated':'übel','woozy':'beschwipst','hot.':'','smiling.':'','frog.':'',
}
# per-emoji curated German keywords (common ones)
EXTRA = {
 '😀':'grinsen freude','😂':'lachen tränen lol haha','🤣':'rofl lachen boden','😊':'glücklich froh','😍':'verliebt','🥰':'verliebt herzen','😘':'kuss bussi',
 '😎':'cool lässig','🤔':'hmm überlegen','😭':'heulen weinen','😢':'traurig träne','😡':'wütend zornig','🤬':'fluchen schimpfen','😱':'schock horror',
 '🙄':'augenrollen genervt','😴':'schlafen müde','🤯':'kopf explodiert umgehauen','🥳':'party feiern geburtstag','🥺':'bitte flehen','😅':'puh erleichtert',
 '😇':'unschuldig engel','🙃':'ironie','😉':'zwinkern','😋':'lecker','😜':'frech','🤪':'verrückt albern','🤗':'umarmung drücken','🤫':'leise pssst','🤐':'schweigen',
 '😬':'oops peinlich','🤤':'sabbern lecker','🤢':'übel eklig','🤮':'kotzen eklig','🥶':'kalt frieren','🥵':'heiß schwitzen','😐':'neutral meh','😑':'meh',
 '😶':'sprachlos','😏':'süffisant','😒':'unbeeindruckt','😔':'nachdenklich traurig','😞':'enttäuscht','😟':'besorgt','😤':'triumph schnauben','😳':'peinlich rot',
 '🫡':'salut','🫠':'schmelzen','💀':'tot totlachen','👻':'gespenst buh','💩':'kacke haufen','🤡':'clown','👽':'außerirdisch ufo','🤖':'roboter bot',
 '👍':'daumen hoch gut ja super like','👎':'daumen runter schlecht nein','👌':'okay perfekt','✌️':'peace frieden','🤞':'daumen drücken glück','🙏':'bitte danke beten',
 '👏':'applaus klatschen bravo','🙌':'hurra jubeln','👋':'hallo tschüss winken hi','💪':'stark kraft muskeln','🤝':'handschlag deal','✋':'stopp hand','🫶':'herzhände liebe',
 '👀':'augen gucken schauen','🧠':'gehirn schlau','❤️':'herz liebe rot','🧡':'herz orange','💛':'herz gelb','💚':'herz grün','💙':'herz blau','💜':'herz lila',
 '🖤':'herz schwarz','🤍':'herz weiß','💔':'gebrochenes herz liebeskummer','💕':'herzen liebe','💯':'hundert perfekt','🔥':'feuer heiß krass','✨':'glitzer funkeln',
 '⭐':'stern','🌟':'stern leuchten','🎉':'party konfetti feier glückwunsch','🎊':'konfetti feier','🎂':'geburtstag torte','🎁':'geschenk','🏆':'pokal sieger gewinner',
 '🥇':'gold erster','✅':'erledigt fertig ok haken','❌':'falsch nein kreuz','⚠️':'achtung warnung','❓':'frage','❗':'ausrufezeichen wichtig','💤':'schlafen zzz',
 '💬':'chat sprechblase','🗿':'moai stein','⛏️':'spitzhacke minecraft','🗡️':'schwert','🏹':'bogen pfeil','🛡️':'schild','💎':'diamant minecraft','🧱':'ziegel block minecraft',
 '🪵':'holz minecraft','🐷':'schwein','🐔':'huhn','🐄':'kuh','🐑':'schaf','🧟':'zombie','🕷️':'spinne','💣':'bombe creeper','🎮':'zocken gaming spielen konsole',
 '🕹️':'zocken gaming','🍕':'pizza essen','🍔':'burger essen','🍟':'pommes','☕':'kaffee','🍺':'bier prost','🍻':'prost anstoßen','🥂':'sekt prost',
 '🎵':'musik note','🎶':'musik noten','📌':'pin wichtig','📎':'büroklammer anhang','💡':'idee','🔔':'benachrichtigung glocke','🔕':'stumm','📷':'foto kamera',
 '💻':'laptop computer','📱':'handy smartphone','⏰':'wecker','🚀':'rakete start','🌈':'regenbogen','☀️':'sonne sonnig','🌧️':'regen','❄️':'schnee kalt',
 '🌙':'mond nacht','🐶':'hund hündchen','🐱':'katze kätzchen','🦊':'fuchs','🐸':'frosch','🦄':'einhorn','🐍':'schlange','🍀':'glück kleeblatt',
 '🇩🇪':'deutschland','🇦🇹':'österreich','🇨🇭':'schweiz','🏳️‍🌈':'regenbogen pride','🏴‍☠️':'pirat',
}
ALIASES = {
 '😄':['smile'],'😀':['grinning'],'😃':['smiley'],'😁':['grin'],'😆':['laughing','satisfied'],'😂':['joy'],'🤣':['rofl'],'🙂':['slight_smile'],
 '😉':['wink'],'😊':['blush'],'😇':['innocent'],'😍':['heart_eyes'],'🥰':['smiling_face_with_hearts'],'😘':['kissing_heart'],'😋':['yum'],
 '😛':['stuck_out_tongue'],'😜':['stuck_out_tongue_winking_eye'],'🤪':['zany'],'🤔':['thinking'],'🤫':['shush'],'😐':['neutral'],'😑':['expressionless'],
 '😏':['smirk'],'😒':['unamused'],'🙄':['eyeroll','rolling_eyes'],'😬':['grimacing'],'😌':['relieved'],'😔':['pensive'],'😴':['sleeping'],
 '😷':['mask'],'🤮':['vomit'],'🥵':['hot'],'🥶':['cold'],'🤯':['exploding_head','mindblown'],'🥳':['partying','party'],'😎':['sunglasses','cool'],
 '🤓':['nerd'],'😕':['confused'],'😟':['worried'],'😮':['open_mouth'],'😲':['astonished'],'😳':['flushed'],'🥺':['pleading'],'😢':['cry'],
 '😭':['sob'],'😱':['scream'],'😖':['confounded'],'😞':['disappointed'],'😓':['sweat'],'😩':['weary'],'😫':['tired_face'],'😤':['triumph'],
 '😡':['rage'],'😠':['angry'],'🤬':['cursing'],'😈':['smiling_imp'],'💀':['skull'],'💩':['poop','poo'],'🤡':['clown'],'👻':['ghost'],
 '👽':['alien'],'🤖':['robot'],'😅':['sweat_smile'],'🙃':['upside_down'],'🫠':['melting'],'🫡':['salute'],
 '❤️':['heart'],'💔':['broken_heart'],'💕':['two_hearts'],'💯':['100'],'💥':['boom'],'💤':['zzz'],'💬':['speech_balloon'],
 '👋':['wave'],'✋':['raised_hand'],'👌':['ok_hand'],'✌️':['v'],'🤞':['crossed_fingers'],'👍':['thumbsup','+1','like'],'👎':['thumbsdown','-1'],
 '👏':['clap'],'🙌':['raised_hands'],'🙏':['pray'],'💪':['muscle'],'👀':['eyes'],'🧠':['brain'],'🤝':['handshake'],'🖕':['middle_finger'],
 '🔥':['fire'],'✨':['sparkles'],'⭐':['star'],'🌟':['star2'],'🎉':['tada'],'🎊':['confetti_ball'],'🎂':['birthday'],'🎁':['gift'],'🏆':['trophy'],
 '✅':['white_check_mark','check'],'❌':['x'],'⚠️':['warning'],'❓':['question'],'❗':['exclamation'],'🚀':['rocket'],'💎':['gem'],'🎮':['video_game'],
 '☕':['coffee'],'🍺':['beer'],'🍻':['beers'],'🍕':['pizza'],'🐶':['dog'],'🐱':['cat'],'🗿':['moyai'],'🤷':['shrug'],'🤦':['facepalm'],
 '🙈':['see_no_evil'],'🙉':['hear_no_evil'],'🙊':['speak_no_evil'],'💜':['purple_heart'],'💙':['blue_heart'],'💚':['green_heart'],'💛':['yellow_heart'],
 '🧡':['orange_heart'],'🖤':['black_heart'],'🤍':['white_heart'],'📌':['pushpin'],'💡':['bulb'],'🤗':['hugging','hug'],'😶':['no_mouth'],'🤐':['zipper_mouth'],
}
def shortcode(name):
    n = name.lower().replace('keycap: #','keycap_hash').replace('keycap: *','keycap_asterisk').replace('flag: ','flag_').replace('’',"").replace("'",'')
    n = re.sub(r'[^a-z0-9+\-]+','_',n).strip('_')
    return n
cats = {k:[] for k in ORDER}
group=None
for line in open(src, encoding='utf-8'):
    if line.startswith('# group:'):
        group=line.split(':',1)[1].strip(); continue
    if 'fully-qualified' not in line or line.startswith('#'): continue
    if group not in GROUPS: continue
    m = re.match(r'.*#\s(\S+)\sE(\d+\.\d+)\s(.+)$', line.rstrip('\n'))
    if not m: continue
    ch, ver, name = m.group(1), float(m.group(2)), m.group(3)
    if ver > 15.0: continue
    if 'skin tone' in name: continue
    words = re.findall(r"[a-z][a-z\-]*", name.lower())
    de = []
    for w in words:
        if w in WORDS and WORDS[w]: de += WORDS[w].split()
    if ch in EXTRA: de = EXTRA[ch].split() + de
    seen=set(); de=[x for x in de if not (x in seen or seen.add(x))]
    codes = [shortcode(name)] + ALIASES.get(ch, [])
    # entry: emoji \t codes(,) \t name \t german-keywords
    cats[GROUPS[group][0]].append('\t'.join([ch, ','.join(codes), name.replace('flag: ','Flagge: '), ' '.join(de)]))
missing = [e for e in ALIASES if not any(x.startswith(e+'\t') for c in cats.values() for x in c)]
print('aliases not found:', missing, file=sys.stderr)
total=sum(len(v) for v in cats.values())
with open(out,'w',encoding='utf-8') as f:
    f.write('// Generated from Unicode emoji-test.txt (v17, filtered to Emoji <= 15.0, no skin tones).\n')
    f.write('// Row format: emoji \\t shortcodes(,) \\t english name \\t german keywords. Rows separated by \\n.\n')
    f.write('// Regenerate: python3 scripts/genemoji.py <emoji-test.txt> src/lib/emoji-data.ts; do not edit by hand.\n\n')
    f.write('export const EMOJI_CATEGORIES = [\n')
    for k in ORDER:
        label = [v[1] for v in GROUPS.values() if v[0]==k][0]
        body = '\n'.join(cats[k]).replace('\\','\\\\').replace('`','\\`').replace('${','\\${')
        f.write(f"  {{ id: '{k}', label: '{label}', data: `{body}` }},\n")
    f.write('] as const\n')
print(total, 'emojis', file=sys.stderr)
