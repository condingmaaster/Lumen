fn lumen_licht_explode(
    game: &crate::game::Game<'_>,
    packet: &horizon_protocol::packets::play::Explode,
) {
    crate::game::lumen_licht::explosion(game, packet);
}
