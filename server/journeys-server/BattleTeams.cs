using System.Text.Json;
using System.Text.Json.Nodes;
using PKHeX.Core;

namespace Journeys.Server;

/// <summary>
/// Chosen teams for battles (Open Singles at level 50: every Pokémon checked at its own level, then battling at 50):
/// a rental team (tools/battle/rentals.mjs: rain, sun, sand...) or up to six of the player's own Vault Pokémon. The
/// phone only names the team, { rental: id } or { vault: [ids] }; the server builds the sets from its own copy of the
/// Vault (PKHeX's legality check, then the Gen 7 projection the app's Battle Dome uses, DomeTeams.Project) and the
/// battle service checks them before any battle starts, so a modified app can't bring a made-up Pokémon.
/// GET /api/teams answers { rentals: [{ id, name, style, species }], vault: [{ id, species, nickname, level, shiny,
/// problem }] } (problem: why that Pokémon can't battle, or null).
/// </summary>
sealed partial class ServerBattles
{
    private const int TeamSize = 6;
    private JsonArray? rentals;

    /// The service's command form of a team the phone named, for the battle and its record.
    internal static JsonObject TeamSpec(Db db, long player, JsonElement team)
    {
        if (team.ValueKind != JsonValueKind.Object) throw new ApiError("Choose a rental team or Pokémon from your Vault.");
        if (team.TryGetProperty("rental", out var rental))
        {
            var id = rental.ValueKind == JsonValueKind.String ? rental.GetString()! : "";
            if (id.Length is 0 or > 32 || !id.All(char.IsAsciiLetterOrDigit)) throw new ApiError("That rental team isn't available.");
            return new JsonObject { ["rental"] = id };
        }
        if (!team.TryGetProperty("vault", out var vault) || vault.ValueKind != JsonValueKind.Array)
            throw new ApiError("Choose a rental team or Pokémon from your Vault.");
        var ids = vault.EnumerateArray().Select(value => value.TryGetInt64(out var id) ? id : 0).ToList();
        if (ids.Count is 0 or > TeamSize || ids.Any(id => id <= 0) || ids.Distinct().Count() != ids.Count)
            throw new ApiError("A team is one to six different Pokémon from your Vault.");
        var sets = new List<string>();
        foreach (var id in ids)
        {
            var row = db.Row("SELECT * FROM vault WHERE id = $id AND player_id = $player AND removed = 0 AND state = 'stored'", ("id", id), ("player", player))
                ?? throw new ApiError("One of those Pokémon isn't in your Vault anymore.");
            var (set, problem) = Set(row);
            if (set is null) throw new ApiError($"{row["nickname"]} can't battle: {problem}");
            sets.Add(set);
        }
        return new JsonObject { ["text"] = string.Join("\n\n", sets), ["vault"] = new JsonArray(ids.Select(id => (JsonNode)id).ToArray()) };
    }

    /// A Vault Pokémon's Showdown set for a Gen 7 battle, or why it can't battle.
    private static (string? Set, string? Problem) Set(Dictionary<string, object?> row)
    {
        try
        {
            if (row["data"] is not string data) return (null, "it has no saved data on the server.");
            var original = EntityFormat.GetFromBytes(Convert.FromBase64String(data)) ?? throw new Journeys.Core.JourneysException("its data can't be read.");
            if (original.IsEgg) return (null, "eggs can't battle.");
            if (original.Species is 0 or > (ushort)Species.Zeraora || original.Format > 7) return (null, "only Pokémon from Gen 1-7 journeys can battle.");
            var legality = Journeys.Core.Legality.Check(original);
            if (!legality.Legal) return (null, legality.Issue ?? "it didn't pass the legality check.");
            return (new ShowdownSet(Journeys.Core.DomeTeams.Project(original)).Text, null);
        }
        catch (Exception error) when (error is Journeys.Core.JourneysException or ArgumentException or FormatException or InvalidOperationException)
        {
            return (null, error.Message);
        }
    }

    /// The battle service checks a team before it battles: the reasons it can't, joined, as a 400.
    internal async Task CheckTeam(JsonObject spec)
    {
        if (!Available) throw new ApiError(503, "Team battles need the server's battle service.");
        var reply = await worker.Send(new JsonObject { ["cmd"] = "check", ["team"] = spec.DeepClone() });
        if (reply["errors"] is JsonArray { Count: > 0 } errors)
            throw new ApiError("That team can't battle: " + string.Join(" ", errors.Select(error => error?.GetValue<string>())));
    }

    private async Task<JsonArray> Rentals()
    {
        if (rentals is null)
        {
            var reply = await worker.Send(new JsonObject { ["cmd"] = "rentals" });
            rentals = reply["rentals"] as JsonArray ?? [];
        }
        return (JsonArray)rentals.DeepClone();
    }

    private static void MapTeams(WebApplication app)
    {
        app.MapGet("/api/teams", async (HttpContext context, Db db) =>
        {
            var battles = context.RequestServices.GetRequiredService<ServerBattles>();
            if (!battles.Available) throw new ApiError(503, "Battles are unavailable on this server.");
            var player = GameApi.PlayerId(context);
            var vault = db.Rows("SELECT * FROM vault WHERE player_id = $player AND removed = 0 AND state = 'stored' ORDER BY id", ("player", player))
                .Select(row =>
                {
                    var (_, problem) = Set(row);
                    return new { id = row["id"], species = row["species"], nickname = row["nickname"], level = row["level"], shiny = row["shiny"], problem };
                }).ToArray();
            return Results.Text(new JsonObject { ["rentals"] = await battles.Rentals(), ["vault"] = JsonSerializer.SerializeToNode(vault) }.ToJsonString(),
                "application/json");
        });
    }
}
