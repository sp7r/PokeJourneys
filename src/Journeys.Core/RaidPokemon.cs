using PKHeX.Core;

namespace Journeys.Core;

/// <summary>
/// A raid's boss for the winner's Vault: a legal wild-style encounter of the species at the raid's level, from the first
/// game family of Gen 3, 4 or 5 that has one (so it can go to as many journeys as possible), shiny when asked if that's
/// legal for it, preferring the handheld games' own encounters over GameCube and event ones. Nothing is written to a
/// save; the Vault takes it like any deposit. Gen 3's roaming legendaries are skipped: those games cut their IVs to
/// almost nothing, so they could never be raised.
///
/// Boost raises one IV of a caught boss to 31 and keeps it legal. In Gen 3 and 4 a Pokémon's IVs come from the same
/// random numbers as its PID, which also sets its nature, gender, ability and shininess, so an IV can't simply be
/// changed: Boost makes the same encounter again with the higher IVs (the others never lower) and the same nature,
/// gender and ability, and moves only that PID and those IVs onto the boss, which keeps everything else (level, moves,
/// EVs, nickname, item, met data). A shiny boss stays shiny through its trainer's secret ID. Gen 5 IVs aren't tied to
/// the PID, so there the IV is just set.
/// </summary>
public static class RaidPokemon
{
    private static readonly GameVersion[][] Families =
    [
        [GameVersion.FR, GameVersion.LG, GameVersion.E, GameVersion.R, GameVersion.S],
        [GameVersion.Pt, GameVersion.HG, GameVersion.SS, GameVersion.D, GameVersion.P],
        [GameVersion.B2, GameVersion.W2, GameVersion.B, GameVersion.W],
    ];
    /// The IVs in PKHeX's order (GetIVs and SetIVs): HP, Attack, Defense, Speed, Sp. Atk, Sp. Def.
    public static readonly string[] Stats = ["HP", "Attack", "Defense", "Speed", "Sp. Atk", "Sp. Def"];
    private const int SpreadsPerTarget = 3000;

    /// A species by National Dex number or English name ("Zapdos", "Mr. Mime"), as raids name their bosses; 0 if unknown.
    public static int SpeciesOf(string value) => int.TryParse(value, out var number) ? number
        : Enumerable.Range(1, 1025).FirstOrDefault(n => string.Equals(SpeciesName.GetSpeciesName((ushort)n, (int)LanguageID.English), value.Trim(), StringComparison.OrdinalIgnoreCase));

    public static PKM Create(int species, int level, bool shiny)
    {
        if (species is < 1 or > 649 || level is < 1 or > 100)
            throw new JourneysException("A raid boss to catch is a Gen 1-5 Pokémon at a level from 1 to 100.");
        // The handheld games' own encounters first, in any generation; GameCube and event encounters only when there's no
        // other, since their IVs can't be raised later (Boost).
        foreach (var own in new[] { true, false })
        foreach (var family in Families)
        {
            var save = BlankSaveFile.Get(family[0]);
            if (species > save.MaxSpeciesID) continue;
            var encounters = Encounters(species, family).Where(encounter => encounter.LevelMin <= level)
                .Where(encounter => encounter is not EncounterStatic3 { IsRoamingTruncatedIVs: true })
                .Where(encounter => own == OwnGame(encounter, family)).ToList();
            // The raid's level first; a legendary's fixed encounter keeps its own level when that one isn't legal.
            foreach (var wantShiny in shiny ? new[] { true, false } : [false])
                foreach (var ownLevel in new[] { false, true })
                    foreach (var encounter in encounters)
                    {
                        var criteria = wantShiny ? EncounterCriteria.Unrestricted with { Shiny = Shiny.Always } : EncounterCriteria.Unrestricted;
                        // The trainer of the encounter's own game: a B2-only encounter caught by a White trainer isn't legal.
                        var trainer = encounter.Version is var v && Array.IndexOf(family, v) >= 0 ? BlankSaveFile.Get(v) : save;
                        if (encounter is not IEncounterConvertible convertible || convertible.ConvertToPKM(trainer, criteria) is not { IsEgg: false } pokemon) continue;
                        pokemon.Species = (ushort)species;
                        pokemon.ClearNickname();
                        if (!ownLevel) pokemon.CurrentLevel = (byte)level;
                        pokemon.RefreshAbility(pokemon.AbilityNumber >> 1);
                        pokemon.Heal();
                        if (wantShiny && !pokemon.IsShiny) continue;
                        if (new LegalityAnalysis(pokemon).Valid) return pokemon;
                    }
        }
        throw new JourneysException("No legal encounter in Gen 3-5 makes that Pokémon at this level.");
    }

    /// One mystery Poké Ball in this many holds a legendary.
    public const int LegendaryOdds = 100;

    /// Whether [species] is a legendary or mythical Pokémon.
    public static bool IsLegendary(ushort species) =>
        SpeciesCategory.IsLegendary(species) || SpeciesCategory.IsSubLegendary(species) || SpeciesCategory.IsMythical(species);

    /// The Mystery Gift Tent's mystery Poké Ball: a random Gen 1-5 Pokémon, met in the wild or as a fixed encounter of the
    /// handheld games (Gen 3 first, so it can go to the most journeys), at that encounter's own level, shiny at the games'
    /// own odds. One in <see cref="LegendaryOdds"/> is a legendary (one its games let you meet, at its own level); the rest
    /// never are.
    public static PKM Mystery(Random random)
    {
        var legendary = random.Next(LegendaryOdds) == 0;
        for (var attempt = 0; attempt < 400; attempt++)
        {
            var species = (ushort)random.Next(1, 650);
            if (IsLegendary(species) != legendary) continue;
            foreach (var family in Families)
            {
                var save = BlankSaveFile.Get(family[0]);
                if (species > save.MaxSpeciesID) continue;
                var encounters = Encounters(species, family).Where(encounter => encounter.Species == species && OwnGame(encounter, family)
                    && encounter is not EncounterStatic3 { IsRoamingTruncatedIVs: true }).ToList();
                if (encounters.Count == 0) continue;
                var encounter = encounters[random.Next(encounters.Count)];
                var trainer = Array.IndexOf(family, encounter.Version) >= 0 ? BlankSaveFile.Get(encounter.Version) : save;
                if (encounter is not IEncounterConvertible convertible
                    || convertible.ConvertToPKM(trainer, EncounterCriteria.Unrestricted) is not { IsEgg: false } pokemon) continue;
                pokemon.ClearNickname();
                pokemon.Heal();
                if (new LegalityAnalysis(pokemon).Valid) return pokemon;
                break;
            }
        }
        throw new JourneysException("The mystery Poké Ball came up empty. Please try again.");
    }

    /// The boss with IV [stat] (an index into Stats) as high as it can legally go, usually 31, and the others where they
    /// were (or a little higher, when the same nature needs it); null when it can't go higher on this Pokémon. Throws if
    /// it's already 31.
    public static PKM? Boost(PKM boss, int stat)
    {
        if (stat is < 0 or > 5) throw new JourneysException("Choose one of the six stats.");
        var ivs = new int[6];
        boss.GetIVs(ivs);
        if (ivs[stat] == 31) throw new JourneysException($"Its {Stats[stat]} is already at its best.");
        if (boss.Generation >= 5)
        {
            var raised = boss.Clone();
            ivs[stat] = 31;
            raised.SetIVs(ivs);
            raised.RefreshChecksum();
            return new LegalityAnalysis(raised).Valid ? raised : null;
        }
        // The encounter it came from, as legality sees it.
        if (new LegalityAnalysis(boss).EncounterMatch is not IEncounterConvertible encounter) return null;
        var trainer = new SimpleTrainerInfo(boss.Version)
        {
            OT = boss.OriginalTrainerName, TID16 = boss.TID16, SID16 = boss.SID16, Gender = boss.OriginalTrainerGender, Language = boss.Language,
        };
        var ability = boss.AbilityNumber switch { 1 => AbilityPermission.OnlyFirst, 2 => AbilityPermission.OnlySecond, _ => AbilityPermission.OnlyHidden };
        // From 31 down: the highest the stat can reach with the others at least where they were and the same nature,
        // gender and ability (each spread of IVs fits only a few PIDs, so for some natures 31 can't be had).
        for (var target = 31; target > ivs[stat]; target--)
            foreach (var want in Spreads(ivs, stat, target))
            {
                var criteria = EncounterCriteria.Unrestricted with
                {
                    IV_HP = (sbyte)want[0], IV_ATK = (sbyte)want[1], IV_DEF = (sbyte)want[2], IV_SPE = (sbyte)want[3], IV_SPA = (sbyte)want[4], IV_SPD = (sbyte)want[5],
                    Nature = boss.Nature, Gender = (Gender)boss.Gender, Ability = ability,
                    // A shiny boss is made shiny again below by its secret ID, which the encounter can't choose.
                    Shiny = boss.IsShiny ? Shiny.Random : Shiny.Never,
                };
                if (encounter.ConvertToPKM(trainer, criteria) is not { } fresh) continue;
                var got = new int[6];
                fresh.GetIVs(got);
                if (!got.AsSpan().SequenceEqual(want) || fresh.Nature != boss.Nature || fresh.Gender != boss.Gender || fresh.AbilityNumber != boss.AbilityNumber) continue;
                var raised = boss.Clone();
                raised.PID = fresh.PID;
                raised.SetIVs(got);
                if (boss.IsShiny) raised.SID16 = (ushort)((fresh.PID >> 16) ^ (fresh.PID & 0xFFFF) ^ boss.TID16);
                raised.RefreshAbility(boss.AbilityNumber >> 1);
                raised.RefreshChecksum();
                if (raised.IsShiny == boss.IsShiny && new LegalityAnalysis(raised).Valid) return raised;
            }
        return null;
    }

    /// IV spreads to try with [stat] at [target] and every other stat at least where it was, the smallest rise in the
    /// others first, so a crystal raises the one stat and the others only as much as a legal spread needs.
    private static IEnumerable<int[]> Spreads(int[] ivs, int stat, int target)
    {
        var others = Enumerable.Range(0, 6).Where(i => i != stat).ToArray();
        var room = others.Sum(i => 31 - ivs[i]);
        var count = 0;
        for (var extra = 0; extra <= room; extra++)
            foreach (var want in Shares(ivs, stat, target, others, 0, extra))
            {
                yield return want;
                if (++count >= SpreadsPerTarget) yield break;
            }
    }

    /// Every way to share [extra] points of rise among others[from..], none past 31.
    private static IEnumerable<int[]> Shares(int[] ivs, int stat, int target, int[] others, int from, int extra)
    {
        var index = others[from];
        if (from == others.Length - 1)
        {
            if (ivs[index] + extra > 31) yield break;
            var want = (int[])ivs.Clone();
            want[stat] = target;
            want[index] += extra;
            yield return want;
            yield break;
        }
        for (var rise = 0; rise <= Math.Min(extra, 31 - ivs[index]); rise++)
            foreach (var want in Shares(ivs, stat, target, others, from + 1, extra - rise))
            {
                want[index] += rise;
                yield return want;
            }
    }

    /// A wild or fixed encounter of the family's own games, which makes its PID and IVs the way Boost can repeat (not a
    /// GameCube, event, gift or trade one).
    private static bool OwnGame(IEncounterable encounter, GameVersion[] family) =>
        Array.IndexOf(family, encounter.Version) >= 0 && encounter is not IFatefulEncounterReadOnly { FatefulEncounter: true }
        && encounter.GetType().Name is var kind && (kind.StartsWith("EncounterSlot", StringComparison.Ordinal) || kind.StartsWith("EncounterStatic", StringComparison.Ordinal));

    private static IEnumerable<IEncounterable> Encounters(int species, GameVersion[] family)
    {
        var save = BlankSaveFile.Get(family[0]);
        var template = EntityBlank.GetBlank(save);
        template.Species = (ushort)species;
        return EncounterMovesetGenerator.GenerateEncounters(template, save, ReadOnlyMemory<ushort>.Empty, family)
            .Where(encounter => !encounter.IsEgg).Distinct()
            .OrderByDescending(encounter => encounter.Species == species);
    }
}
