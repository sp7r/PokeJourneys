namespace Journeys.Server;

/// <summary>
/// Starting prices for the Auction House, for one item: ballparks the owner chose from another game's player market
/// (late 2026), where players also trade money earned in game; ours run about the same or a little higher. The test
/// bots (Bots.cs) find these items on journeys and trade them around these prices, and the Auctioneer suggests asking
/// prices from them for an item the shop doesn't sell and nobody has listed. Players' listings set the real prices from
/// there. Keys are wallet keys: mart:&lt;the bag's name for it, in lower case&gt;, tm:&lt;move number&gt;.
/// </summary>
internal static class MarketGuide
{
    internal static readonly IReadOnlyDictionary<string, long> Reference = new Dictionary<string, long>
    {
        // Held items for battle.
        ["mart:choice band"] = 90_000, ["mart:choice specs"] = 88_000, ["mart:choice scarf"] = 87_000, ["mart:eviolite"] = 93_000,
        ["mart:life orb"] = 51_000, ["mart:muscle band"] = 48_000, ["mart:wise glasses"] = 45_800, ["mart:rocky helmet"] = 45_600,
        ["mart:scope lens"] = 46_000, ["mart:toxic orb"] = 35_000, ["mart:flame orb"] = 29_600, ["mart:iron ball"] = 25_500,
        ["mart:shell bell"] = 16_800, ["mart:leftovers"] = 15_000, ["mart:heat rock"] = 15_200, ["mart:zoom lens"] = 13_800,
        ["mart:binding band"] = 9_990, ["mart:expert belt"] = 9_400, ["mart:ring target"] = 7_000, ["mart:wide lens"] = 4_700,
        ["mart:big root"] = 4_500, ["mart:sticky barb"] = 3_500, ["mart:icy rock"] = 3_270, ["mart:focus band"] = 2_460,
        ["mart:focus sash"] = 1_000, ["mart:white herb"] = 1_000, ["mart:quick claw"] = 1_000, ["mart:damp rock"] = 1_000,
        ["mart:air balloon"] = 900, ["mart:red card"] = 850, ["mart:eject button"] = 800, ["mart:mental herb"] = 790,
        ["mart:power herb"] = 680, ["mart:light clay"] = 390, ["mart:smooth rock"] = 380, ["mart:black sludge"] = 200,
        // Evolution items.
        ["mart:fire stone"] = 2_670, ["mart:water stone"] = 5_370, ["mart:thunder stone"] = 2_700, ["mart:leaf stone"] = 1_700,
        ["mart:moon stone"] = 2_990, ["mart:sun stone"] = 2_980, ["mart:shiny stone"] = 2_100, ["mart:dusk stone"] = 2_410,
        ["mart:dawn stone"] = 10_900, ["mart:oval stone"] = 1_090, ["mart:metal coat"] = 3_790, ["mart:king’s rock"] = 1_620,
        ["mart:dragon scale"] = 2_000, ["mart:upgrade"] = 1_550, ["mart:dubious disc"] = 26_000, ["mart:protector"] = 3_000,
        ["mart:electirizer"] = 8_000, ["mart:magmarizer"] = 6_800, ["mart:reaper cloth"] = 2_600, ["mart:razor claw"] = 30_000,
        ["mart:razor fang"] = 1_060, ["mart:deep sea tooth"] = 5_000, ["mart:deep sea scale"] = 17_900,
        // Breeding and training.
        ["mart:everstone"] = 4_900, ["mart:destiny knot"] = 540, ["mart:power weight"] = 9_700, ["mart:power bracer"] = 10_700,
        ["mart:power belt"] = 11_000, ["mart:power lens"] = 10_900, ["mart:power band"] = 10_800, ["mart:power anklet"] = 11_000,
        ["mart:macho brace"] = 8_500, ["mart:lucky egg"] = 47_800, ["mart:amulet coin"] = 18_000, ["mart:soothe bell"] = 14_800,
        ["mart:charcoal"] = 3_980, ["mart:mystic water"] = 3_820, ["mart:miracle seed"] = 3_760, ["mart:magnet"] = 4_000,
        ["mart:never-melt ice"] = 3_810, ["mart:black belt"] = 3_950, ["mart:soft sand"] = 3_500, ["mart:twisted spoon"] = 3_800,
        ["mart:spell tag"] = 3_780, ["mart:dragon fang"] = 3_770, ["mart:silk scarf"] = 6_250,
        // Medicine.
        ["mart:hp up"] = 2_350, ["mart:protein"] = 2_470, ["mart:iron"] = 2_000, ["mart:calcium"] = 2_000, ["mart:zinc"] = 1_600,
        ["mart:carbos"] = 2_400, ["mart:pp up"] = 6_800, ["mart:pp max"] = 17_800, ["mart:rare candy"] = 9_000,
        ["mart:max revive"] = 9_400, ["mart:ether"] = 3_000, ["mart:max ether"] = 8_990, ["mart:elixir"] = 7_300,
        ["mart:max elixir"] = 15_800, ["mart:full restore"] = 3_560, ["mart:max potion"] = 2_450, ["mart:revive"] = 2_950,
        // Berries.
        ["mart:lum berry"] = 855, ["mart:sitrus berry"] = 972, ["mart:leppa berry"] = 769, ["mart:chesto berry"] = 700,
        ["mart:pomeg berry"] = 704, ["mart:kelpsy berry"] = 710, ["mart:qualot berry"] = 728, ["mart:hondew berry"] = 720,
        ["mart:grepa berry"] = 715, ["mart:tamato berry"] = 730, ["mart:liechi berry"] = 818, ["mart:salac berry"] = 797,
        ["mart:petaya berry"] = 812, ["mart:starf berry"] = 987, ["mart:occa berry"] = 842, ["mart:yache berry"] = 1_080,
        ["mart:chople berry"] = 976, ["mart:shuca berry"] = 900,
        // Poké Balls.
        ["mart:ultra ball"] = 1_310, ["mart:timer ball"] = 1_220, ["mart:quick ball"] = 1_310, ["mart:dusk ball"] = 1_300,
        ["mart:love ball"] = 5_730, ["mart:lure ball"] = 20_000, ["mart:heavy ball"] = 2_450, ["mart:level ball"] = 2_000,
        ["mart:moon ball"] = 820, ["mart:friend ball"] = 900, ["mart:fast ball"] = 1_790, ["mart:premier ball"] = 500,
        // Valuables.
        ["mart:nugget"] = 5_000, ["mart:big nugget"] = 17_500, ["mart:pearl"] = 2_000, ["mart:big pearl"] = 3_750,
        ["mart:star piece"] = 4_900, ["mart:stardust"] = 2_000, ["mart:comet shard"] = 12_600, ["mart:heart scale"] = 5_300,
        // TMs (by move): Earthquake, Thunderbolt, Ice Beam, Psychic, Flamethrower, Toxic, Protect, Substitute, Swords
        // Dance, Stealth Rock, U-turn, Volt Switch, Hidden Power, Focus Blast, Flash Cannon, Thunder Wave, Giga Drain, Rest.
        ["tm:89"] = 32_900, ["tm:85"] = 32_000, ["tm:58"] = 25_800, ["tm:94"] = 32_900, ["tm:53"] = 32_800, ["tm:92"] = 27_600,
        ["tm:182"] = 11_000, ["tm:164"] = 33_000, ["tm:14"] = 33_000, ["tm:446"] = 32_900, ["tm:369"] = 30_000,
        ["tm:521"] = 32_900, ["tm:237"] = 32_900, ["tm:411"] = 26_400, ["tm:430"] = 26_400, ["tm:86"] = 26_400,
        ["tm:202"] = 21_500, ["tm:156"] = 20_000,
    };

    private static readonly string[] Keys = [.. Reference.Keys];

    /// A random item a bot finds on a journey, and how many: cheap ones (not TMs) one to three at a time.
    internal static (string Item, int Count) Find(Random random)
    {
        var item = Keys[random.Next(Keys.Length)];
        var count = Reference[item] < 3_000 && !item.StartsWith("tm:", StringComparison.Ordinal) ? random.Next(1, 4) : 1;
        return (item, count);
    }

    /// A seller's asking price for [count] of [item]: 0-35% above the guide, or just under the cheapest listing when
    /// that's lower (but not under 85% of the guide), rounded to three figures.
    internal static long Ask(Random random, string item, long count, long? cheapest)
    {
        var each = Reference[item] * (1.0 + random.NextDouble() * 0.35);
        if (cheapest is { } low && low < each) each = Math.Max(low * (0.95 + random.NextDouble() * 0.04), Reference[item] * 0.85);
        return Math.Clamp(Round(each * count), 1, Auction.MaxPrice);
    }

    /// The most a buyer pays for one [item]: 80-125% of the guide, so bargains sell fast and dear listings wait.
    internal static long Offer(Random random, string item) => (long)(Reference[item] * (0.8 + random.NextDouble() * 0.45));

    private static long Round(double value)
    {
        if (value < 1000) return Math.Max(1, (long)Math.Round(value / 10) * 10);
        var step = Math.Pow(10, Math.Floor(Math.Log10(value)) - 2);
        return (long)(Math.Round(value / step) * step);
    }
}
