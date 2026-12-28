package de.jona.lumenlicht.mixin;

import de.jona.lumenlicht.LumenLichtForgeClient;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.MultiPlayerGameMode;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Gleiche Stelle wie Fabric API ({@code ClientPlayerBlockBreakEvents.AFTER}): direkt vor
 * {@code Block.destroy} in {@code destroyBlock}, also nur wenn der Client den Block wirklich entfernt hat.
 * Den alten Zustand merken wir am Methodenanfang, weil der Block dort schon Luft ist.
 * Bewusst ohne Lambdas, innere Klassen und MixinExtras.
 */
@Mixin(MultiPlayerGameMode.class)
public abstract class MultiPlayerGameModeMixin {
    @Shadow @Final private Minecraft minecraft;

    @Unique private BlockState lumenlicht$oldState;

    @Inject(method = "destroyBlock", at = @At("HEAD"))
    private void lumenlicht$captureState(BlockPos pos, CallbackInfoReturnable<Boolean> cir) {
        try {
            lumenlicht$oldState = minecraft.level == null ? null : minecraft.level.getBlockState(pos);
        } catch (Throwable t) {
            lumenlicht$oldState = null;
        }
    }

    @Inject(method = "destroyBlock", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/world/level/block/Block;destroy(Lnet/minecraft/world/level/LevelAccessor;Lnet/minecraft/core/BlockPos;Lnet/minecraft/world/level/block/state/BlockState;)V"))
    private void lumenlicht$afterBreak(BlockPos pos, CallbackInfoReturnable<Boolean> cir) {
        BlockState state = lumenlicht$oldState;
        lumenlicht$oldState = null;
        if (state != null) LumenLichtForgeClient.onBlockBreak(state);
    }
}
