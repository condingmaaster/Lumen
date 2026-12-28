package de.jona.lumenlicht;

import net.minecraftforge.api.distmarker.Dist;
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.loading.FMLEnvironment;

/**
 * Forge-Einstieg fuer Lumen Licht. Der Mod ist reiner Client-Mod; auf einem dedizierten Server
 * tut er nichts (die Client-Klassen werden dort gar nicht erst geladen).
 */
@Mod(LumenCore.MOD_ID)
public final class LumenLichtForge {
    public LumenLichtForge() {
        if (FMLEnvironment.dist == Dist.CLIENT) LumenLichtForgeClient.init();
    }
}
