namespace Journeys.Server;

/// <summary>
/// Matchmaking for battles between players. Over the live connection a player joins a playlist's queue, and the server
/// pairs them with the player who has waited longest there (never one with a block between them either way), then
/// starts the battle as an accepted battle request does: battle_start to both. Open playlists: casual (Random Singles,
/// not rated) and open (Open Singles at level 50, not rated: each player brings a team, { rental } or { vault: [ids] },
/// built and checked when they join, BattleTeams.cs). The queue is kept in memory and only while the player is
/// connected; a player still searching after ten minutes is taken out of it.
///
/// { type: "queue", playlist, team? } joins, { type: "unqueue" } leaves and { type: "matchmaking" } asks. Each answers
/// { type: "matchmaking", searching, playlist, waited (seconds), players: { searching, battling }, reason? }, where
/// reason says why a join was refused, and expired is true when the wait ran out. Everyone searching hears it again
/// whenever the numbers change. battling counts the players in an unfinished battle between players.
/// </summary>
sealed partial class Live
{
    private static readonly string[] Playlists = ["casual", "open"];
    private static readonly TimeSpan QueueLimit = TimeSpan.FromMinutes(10);
    private sealed record Seeker(Client Client, string Playlist, DateTime Since, System.Text.Json.Nodes.JsonObject? Team);
    private readonly List<Seeker> queue = [];

    /// How many players are searching and how many are in a battle between players (also on the admin console).
    public object MatchmakingCounts()
    {
        int searching;
        lock (queue) searching = queue.Count;
        var battling = battles.Values.Where(b => !b.Ended).SelectMany(b => b.Players).Distinct().Count();
        return new { searching, battling };
    }

    private object MatchmakingState(Client client, string? reason = null, bool expired = false)
    {
        Seeker? mine;
        lock (queue) mine = queue.FirstOrDefault(s => s.Client == client);
        return new
        {
            type = "matchmaking", searching = mine is not null, playlist = mine?.Playlist,
            waited = mine is null ? 0 : (int)(DateTime.UtcNow - mine.Since).TotalSeconds,
            players = MatchmakingCounts(), reason, expired
        };
    }

    private async Task Queue(Client client, System.Text.Json.JsonElement message)
    {
        var playlist = message.TryGetProperty("playlist", out var p) && p.ValueKind == System.Text.Json.JsonValueKind.String ? p.GetString()! : "";
        string? refusal = null;
        if (!Playlists.Contains(playlist)) refusal = "That playlist isn't open yet.";
        else if (battles.Values.Any(b => !b.Ended && b.Players.Contains(client.Id))) refusal = "Finish your battle first.";
        System.Text.Json.Nodes.JsonObject? team = null;
        if (refusal is null && playlist == "open")
        {
            try
            {
                if (referee is not { Available: true }) throw new ApiError(503, "Team battles need the server's battle service.");
                if (!message.TryGetProperty("team", out var chosen)) throw new ApiError("Choose a team first.");
                using (var db = new Db(connectionString)) team = ServerBattles.TeamSpec(db, client.Id, chosen);
                await referee.CheckTeam(team);
            }
            catch (ApiError error) { refusal = error.Message; }
        }
        if (refusal is not null)
        {
            await Send(client, MatchmakingState(client, refusal));
            return;
        }
        Seeker? match;
        lock (queue)
        {
            queue.RemoveAll(s => s.Client == client);
            match = queue.FirstOrDefault(s => s.Playlist == playlist && s.Client.Id != client.Id && !Apart(client.Id, s.Client.Id)
                && clients.TryGetValue(s.Client.Id, out var connected) && connected == s.Client);
            if (match is not null) queue.Remove(match);
            else queue.Add(new Seeker(client, playlist, DateTime.UtcNow, team));
        }
        await Expire();
        if (match is null)
        {
            logger.LogInformation("{Name} is searching for a {Playlist} battle", client.Name, playlist);
            await Announce();
            return;
        }
        logger.LogInformation("Matched {A} and {B} for a {Playlist} battle after {Seconds:0} seconds", match.Client.Name, client.Name,
            playlist, (DateTime.UtcNow - match.Since).TotalSeconds);
        await StartBattle(match.Client, client, playlist == "open" ? [match.Team!, team!] : null, matchmade: true);
        await Send(match.Client, MatchmakingState(match.Client));
        await Send(client, MatchmakingState(client));
        await Announce();
    }

    private async Task Unqueue(Client client)
    {
        int removed;
        lock (queue) removed = queue.RemoveAll(s => s.Client == client);
        if (client.Socket.State == System.Net.WebSockets.WebSocketState.Open) await Send(client, MatchmakingState(client));
        if (removed > 0) await Announce();
    }

    /// Takes players out of the queue: the ones who waited too long, told so.
    private async Task Expire()
    {
        Seeker[] old;
        var limit = DateTime.UtcNow - QueueLimit;
        lock (queue)
        {
            old = queue.Where(s => s.Since < limit).ToArray();
            queue.RemoveAll(s => s.Since < limit);
        }
        foreach (var seeker in old)
            await Send(seeker.Client, MatchmakingState(seeker.Client, "No opponent turned up in ten minutes. Talk to the matchmaking attendant to search again.", true));
    }

    /// The new numbers to everyone searching.
    private async Task Announce()
    {
        Seeker[] searching;
        lock (queue) searching = [.. queue];
        foreach (var seeker in searching) await Send(seeker.Client, MatchmakingState(seeker.Client));
    }

    /// A battle between these players started some other way (an accepted battle request): they stop searching.
    private void LeaveQueue(params long[] players)
    {
        lock (queue) queue.RemoveAll(s => players.Contains(s.Client.Id));
    }
}
