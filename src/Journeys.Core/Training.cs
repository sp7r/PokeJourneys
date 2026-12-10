using PKHeX.Core;

namespace Journeys.Core;

/// <summary>
/// The Hyperbolic Time Chamber's training (the server's Chamber.cs): one stat's effort values raised while a Pokémon
/// trains, at most 252 in a stat and 510 in all, as the games allow. The result must stay legal: a Pokémon still at the
/// level it was met at can't have more than 100 in a stat in Gen 3-4 (only vitamins could have given them), so the gain
/// stops where PKHeX's legality check still passes. Gen 1-2 Pokémon don't train here: their stat experience fails
/// PKHeX's check whatever the value.
/// </summary>
public static class Training
{
    public const int MostInStat = 252, MostInAll = 510;

    /// Whether [pokemon] can train here (a Pokémon from Gen 3 on).
    public static bool CanTrain(PKM pokemon) => pokemon.Format >= 3;

    /// [pokemon] with up to [gain] more effort values in [stat] (0 HP, 1 Attack, 2 Defense, 3 Speed, 4 Sp. Atk, 5 Sp. Def):
    /// within the limits and still legal. Answers the trained Pokémon (a copy), what it gained, and whether legality
    /// stopped it short of the limits.
    public static (PKM Pokemon, int Gained, bool Limited) Raise(PKM pokemon, int stat, int gain)
    {
        if (stat is < 0 or > 5) throw new JourneysException("Choose one of the six stats.");
        if (!CanTrain(pokemon)) throw new JourneysException("The Hyperbolic Time Chamber trains Pokémon from Gen 3 games on.");
        var evs = new int[6];
        pokemon.GetEVs(evs);
        var now = evs[stat];
        var target = Math.Min(Math.Min(MostInStat, pokemon.MaxEV), now + Math.Max(0, gain));
        target = Math.Min(target, now + Math.Max(0, MostInAll - evs.Sum()));
        // The highest legal value from the target down, 4 at a time.
        var limited = false;
        for (var value = target; value > now; value = Math.Max(now, value - 4), limited = true)
        {
            var trained = pokemon.Clone();
            evs[stat] = value;
            trained.SetEVs(evs);
            trained.RefreshChecksum();
            if (new LegalityAnalysis(trained).Valid) return (trained, value - now, limited);
        }
        return (pokemon.Clone(), 0, target > now);
    }
}
