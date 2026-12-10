using PKHeX.Core;

namespace Journeys.Core;

/// <summary>
/// The Move Tutor's house (the server's MoveTutors.cs): moves a Pokémon can be taught, from PKHeX's own record of what
/// it could have learned (its encounter and evolutions, in every game it has been in). The reminder teaches level-up
/// moves it has passed; the tutor teaches the move tutors' moves of its games (the punches in FireRed, Draco Meteor in
/// Platinum...). A move is offered only if the Pokémon stays legal with it, and teaching checks that again.
/// </summary>
public static class MoveTutor
{
    public const string Reminder = "reminder", Tutor = "tutor";
    private static readonly string[] MoveNames = GameInfo.GetStrings("en").movelist;

    public static string MoveName(int move) => move > 0 && move < MoveNames.Length ? MoveNames[move] : "";

    /// The moves [pokemon] can learn from the reminder or the tutor ([kind]) that it doesn't know, by name.
    public static IReadOnlyList<int> Moves(PKM pokemon, string kind)
    {
        var type = kind switch
        {
            Reminder => MoveSourceType.Reminder,
            Tutor => MoveSourceType.AllTutors,
            _ => throw new JourneysException("Choose the move reminder or the move tutor."),
        };
        var analysis = new LegalityAnalysis(pokemon);
        if (!analysis.Valid) return [];
        var possible = LearnPossible.Get(pokemon, analysis.EncounterOriginal, analysis.Info.EvoChainsAllGens, type);
        var known = pokemon.Moves.ToHashSet();
        var slot = Array.IndexOf(pokemon.Moves, (ushort)0) is var empty and >= 0 ? empty : 3;
        return Enumerable.Range(1, possible.Length - 1)
            .Where(move => possible[move] && !known.Contains((ushort)move) && MoveName(move).Length > 0)
            .Where(move => Legal(pokemon, move, slot) is not null)
            .OrderBy(MoveName, StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// [pokemon] with [move] in [slot] (0-3: the move it forgets, or its first empty slot), full PP and no PP Ups on it.
    /// Throws unless the reminder or tutor ([kind]) offers that move and the result is legal.
    public static PKM Teach(PKM pokemon, int move, int slot, string kind)
    {
        var moves = pokemon.Moves;
        var empty = Array.IndexOf(moves, (ushort)0);
        if (slot is < 0 or > 3 || moves[slot] == 0 && slot != empty) throw new JourneysException("Choose a move to forget.");
        if (!Moves(pokemon, kind).Contains(move)) throw new JourneysException($"{MoveName(move)} isn't a move it can learn here.");
        return Legal(pokemon, move, slot) ?? throw new JourneysException($"It can't learn {MoveName(move)} that way.");
    }

    private static PKM? Legal(PKM pokemon, int move, int slot)
    {
        var taught = pokemon.Clone();
        taught.SetMove(slot, (ushort)move);
        switch (slot)
        {
            case 0: taught.Move1_PPUps = 0; break;
            case 1: taught.Move2_PPUps = 0; break;
            case 2: taught.Move3_PPUps = 0; break;
            default: taught.Move4_PPUps = 0; break;
        }
        taught.SetMaximumPPCurrent(taught.Moves);
        taught.RefreshChecksum();
        return new LegalityAnalysis(taught).Valid ? taught : null;
    }
}
