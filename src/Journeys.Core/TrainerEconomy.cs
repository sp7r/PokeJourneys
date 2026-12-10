using System.Diagnostics;
using System.Text;
using PKHeX.Core;

namespace Journeys.Core;

public sealed record ShopItem(string Id, string Label, int Price, int Owned, int Limit);
public sealed record ShopView(int Money, bool Ready, List<ShopItem> Stock, Dictionary<string, int> Bag);
public sealed record EconomyWallet(bool Ready, int Money, Dictionary<string, int> Items);
public sealed record EconomyWrite(string Journey, string Digest, JourneyFunds Funds,
    Dictionary<int, int>? PendingMachines = null, Dictionary<int, int>? Machines = null);

public sealed class EconomyData
{
    public JourneyFunds? Funds { get; set; }
    public Dictionary<string, JourneyFunds> LastRead { get; set; } = [];
    public Dictionary<int, int> Machines { get; set; } = [];
    public HashSet<string> Costumes { get; set; } = [];
    public Dictionary<string, Dictionary<int, int>> LastMachines { get; set; } = [];
    public bool ImportedMachines { get; set; }
    // Undelivered purchases from the version that sold journey-specific TMs.
    public Dictionary<string, Dictionary<int, int>> PendingMachines { get; set; } = [];
    public EconomyWrite? Writing { get; set; }
}

/// <summary>One wallet, bag, and wardrobe per trainer, with TMs shared by the move they teach.</summary>
public sealed class TrainerEconomy(JourneysPaths paths, string account)
{
    private const int MaxBalance = 9_999_999;
    private const int MachinePrice = 3_000;
    /// The counters that sell bag items: the Poké Mart, the Hyperbolic Time Chamber, the Daycare and the Mystery Gift
    /// Tent. "tm" (the TM & HM Shop) and "costumes" are the others. The Battle Dome's prize counter (Prizes) is
    /// the server's alone, so the bridge doesn't list it.
    public static readonly string[] Counters = ["mart", "chamber", "daycare", "tent"];
    /// The Battle Dome's prize counter: its prices are Battle Points, which only battles on the server give.
    public const string Prizes = "prizes";
    // What each counter sells and for how much (the shop inventory plan). A group is one of the Mystery Gift Tent's
    // weekly rotations: each week the Tent stocks a few of its items (Rotation); the rest are always in stock.
    private static readonly (string Shop, string? Group, (string Name, int Price)[] Items)[] Shelves =
    [
        ("mart", null, [("Poké Ball", 200), ("Great Ball", 600), ("Ultra Ball", 1_200), ("Net Ball", 1_000),
            ("Dive Ball", 1_000), ("Nest Ball", 1_000), ("Repeat Ball", 1_000), ("Timer Ball", 1_000),
            ("Luxury Ball", 1_000), ("Dusk Ball", 1_000), ("Quick Ball", 1_000), ("Heal Ball", 300), ("Potion", 300),
            ("Super Potion", 700), ("Hyper Potion", 1_200), ("Max Potion", 2_500), ("Full Restore", 3_000),
            ("Antidote", 100), ("Paralyze Heal", 200), ("Awakening", 250), ("Burn Heal", 250), ("Ice Heal", 250),
            ("Full Heal", 600), ("Revive", 1_500), ("Fresh Water", 200), ("Soda Pop", 300), ("Lemonade", 350),
            ("Moomoo Milk", 500), ("Energy Powder", 500), ("Energy Root", 800), ("Heal Powder", 450),
            ("Revival Herb", 2_800), ("Repel", 350), ("Super Repel", 500), ("Max Repel", 700), ("Escape Rope", 550),
            ("Honey", 100), ("X Attack", 500), ("X Defense", 550), ("X Speed", 350), ("X Sp. Atk", 350),
            ("X Sp. Def", 350), ("X Accuracy", 950), ("Dire Hit", 650), ("Guard Spec.", 700), ("Poké Doll", 1_000),
            ("Fluffy Tail", 1_000), ("Poké Toy", 1_000)]),
        ("chamber", null, [("HP Up", 9_800), ("Protein", 9_800), ("Iron", 9_800), ("Calcium", 9_800), ("Zinc", 9_800),
            ("Carbos", 9_800), ("Health Feather", 1_200), ("Muscle Feather", 1_200), ("Resist Feather", 1_200),
            ("Genius Feather", 1_200), ("Clever Feather", 1_200), ("Swift Feather", 1_200), ("Pomeg Berry", 900),
            ("Kelpsy Berry", 900), ("Qualot Berry", 900), ("Hondew Berry", 900), ("Grepa Berry", 900),
            ("Tamato Berry", 900), ("Power Weight", 10_000), ("Power Bracer", 10_000), ("Power Belt", 10_000),
            ("Power Lens", 10_000), ("Power Band", 10_000), ("Power Anklet", 10_000), ("Macho Brace", 10_000)]),
        ("daycare", null, [("Everstone", 5_000), ("Destiny Knot", 1_000), ("Sea Incense", 9_600), ("Wave Incense", 9_600),
            ("Odd Incense", 9_600), ("Rock Incense", 9_600), ("Rose Incense", 9_600), ("Full Incense", 9_600),
            ("Lax Incense", 9_600), ("Luck Incense", 9_600), ("Pure Incense", 9_600)]),
        ("tent", null, [("Ether", 3_600), ("Max Ether", 11_000), ("Elixir", 8_800), ("Max Elixir", 19_000),
            ("Max Revive", 11_000)]),
        ("tent", "Poké Balls", [("Fast Ball", 2_200), ("Level Ball", 2_400), ("Lure Ball", 24_000),
            ("Heavy Ball", 2_900), ("Love Ball", 6_900), ("Friend Ball", 1_100), ("Moon Ball", 1_000)]),
        ("tent", "Medicine", [("Berry Juice", 240), ("Lava Cookie", 480), ("Old Gateau", 600), ("Casteliacone", 480),
            ("Sweet Heart", 360), ("Rage Candy Bar", 1_600), ("Rare Candy", 11_000), ("Sacred Ash", 12_000)]),
        ("tent", "Healing berries", [("Cheri Berry", 900), ("Chesto Berry", 900), ("Pecha Berry", 900),
            ("Rawst Berry", 900), ("Aspear Berry", 900), ("Persim Berry", 900), ("Lum Berry", 1_000),
            ("Oran Berry", 900), ("Leppa Berry", 900), ("Sitrus Berry", 1_200)]),
        ("tent", "Battle berries", [("Figy Berry", 1_100), ("Wiki Berry", 1_100), ("Mago Berry", 1_100),
            ("Aguav Berry", 1_100), ("Iapapa Berry", 1_100), ("Liechi Berry", 1_200), ("Ganlon Berry", 1_200),
            ("Salac Berry", 1_200), ("Petaya Berry", 1_200), ("Apicot Berry", 1_200), ("Lansat Berry", 1_200),
            ("Starf Berry", 1_200), ("Micle Berry", 1_200), ("Custap Berry", 1_200), ("Jaboca Berry", 1_200),
            ("Rowap Berry", 1_200), ("Enigma Berry", 1_200)]),
        ("tent", "Type-resist berries", [("Occa Berry", 1_100), ("Passho Berry", 1_100), ("Wacan Berry", 1_100),
            ("Rindo Berry", 1_100), ("Yache Berry", 1_100), ("Chople Berry", 1_100), ("Kebia Berry", 1_100),
            ("Shuca Berry", 1_100), ("Coba Berry", 1_100), ("Payapa Berry", 1_100), ("Tanga Berry", 1_100),
            ("Charti Berry", 1_100), ("Kasib Berry", 1_100), ("Haban Berry", 1_100), ("Colbur Berry", 1_100),
            ("Babiri Berry", 1_100), ("Chilan Berry", 1_100)]),
        // The Battle Dome's prize counter, priced in Battle Points.
        (Prizes, null, [("Choice Band", 48), ("Choice Specs", 48), ("Choice Scarf", 48), ("Eviolite", 48),
            ("Life Orb", 32), ("Muscle Band", 24), ("Wise Glasses", 24), ("Rocky Helmet", 24), ("Scope Lens", 24),
            ("Focus Sash", 16), ("Toxic Orb", 16), ("Flame Orb", 16), ("Iron Ball", 12), ("PP Max", 12), ("PP Up", 4)]),
        ("tent", "Held items", [("Shell Bell", 20_000), ("Leftovers", 18_000), ("Heat Rock", 18_000),
            ("Zoom Lens", 17_000), ("Binding Band", 12_000), ("Expert Belt", 12_000), ("Ring Target", 8_400),
            ("Wide Lens", 5_600), ("Big Root", 5_400), ("Icy Rock", 3_900), ("Sticky Barb", 4_200), ("Focus Band", 3_000),
            ("White Herb", 1_200), ("Quick Claw", 1_200), ("Damp Rock", 1_200),
            ("Air Balloon", 1_200), ("Red Card", 1_200), ("Eject Button", 1_200), ("Mental Herb", 1_200),
            ("Power Herb", 1_200), ("Float Stone", 1_200), ("Light Clay", 660), ("Smooth Rock", 660),
            ("Cell Battery", 660), ("Lagging Tail", 660), ("Metronome", 660), ("Grip Claw", 660),
            ("Black Sludge", 660), ("Shed Shell", 660), ("Bright Powder", 660), ("Absorb Bulb", 660)]),
        ("tent", "Evolution stones", [("Fire Stone", 3_200), ("Thunder Stone", 3_200), ("Moon Stone", 3_600),
            ("Sun Stone", 3_600), ("Water Stone", 6_400), ("Leaf Stone", 2_000), ("Shiny Stone", 2_500),
            ("Dusk Stone", 2_900), ("Dawn Stone", 13_000)]),
        ("tent", "Evolution items", [("Oval Stone", 1_300), ("Metal Coat", 4_500), ("Protector", 3_600),
            ("Reaper Cloth", 3_100), ("King’s Rock", 1_900), ("Dragon Scale", 2_400), ("Up-Grade", 1_900),
            ("Razor Fang", 1_300), ("Electirizer", 9_600), ("Magmarizer", 8_200), ("Deep Sea Tooth", 6_000),
            ("Deep Sea Scale", 21_000), ("Dubious Disc", 31_000), ("Razor Claw", 36_000), ("Prism Scale", 20_000)]),
        ("tent", "Type boosters", [("Charcoal", 4_500), ("Mystic Water", 4_500), ("Miracle Seed", 4_500),
            ("Magnet", 4_500), ("Never-Melt Ice", 4_500), ("Black Belt", 4_500), ("Poison Barb", 4_500),
            ("Soft Sand", 4_500), ("Sharp Beak", 4_500), ("Twisted Spoon", 4_500), ("Silver Powder", 4_500),
            ("Hard Stone", 4_500), ("Spell Tag", 4_500), ("Dragon Fang", 4_500), ("Black Glasses", 4_500),
            ("Silk Scarf", 7_500)]),
        ("tent", "Gems", [("Normal Gem", 1_200), ("Fire Gem", 1_200), ("Water Gem", 1_200), ("Electric Gem", 1_200),
            ("Grass Gem", 1_200), ("Ice Gem", 1_200), ("Fighting Gem", 1_200), ("Poison Gem", 1_200),
            ("Ground Gem", 1_200), ("Flying Gem", 1_200), ("Psychic Gem", 1_200), ("Bug Gem", 1_200), ("Rock Gem", 1_200),
            ("Ghost Gem", 1_200), ("Dragon Gem", 1_200), ("Dark Gem", 1_200), ("Steel Gem", 1_200)]),
        ("tent", "Plates", [("Flame Plate", 12_000), ("Splash Plate", 12_000), ("Zap Plate", 12_000),
            ("Meadow Plate", 12_000), ("Icicle Plate", 12_000), ("Fist Plate", 12_000), ("Toxic Plate", 12_000),
            ("Earth Plate", 12_000), ("Sky Plate", 12_000), ("Mind Plate", 12_000), ("Insect Plate", 12_000),
            ("Stone Plate", 12_000), ("Spooky Plate", 12_000), ("Draco Plate", 12_000), ("Dread Plate", 12_000),
            ("Iron Plate", 12_000)]),
        ("tent", "Training items", [("Lucky Egg", 57_000), ("Amulet Coin", 22_000), ("Soothe Bell", 18_000),
            ("Cleanse Tag", 4_500), ("Smoke Ball", 1_100), ("Light Ball", 2_400), ("Thick Club", 2_400),
            ("Lucky Punch", 1_200), ("Metal Powder", 1_200), ("Leek", 1_200), ("Quick Powder", 1_200)]),
    ];
    // The TM & HM Shop's rotations: its stronger TMs at their tier's price, a few a week; every other TM is a staple
    // at MachinePrice, and the strongest (PrizeMachines) are Battle Dome prizes. Names are the moves as
    // JourneyBag.MoveName gives them.
    private static readonly string[] PrizeMachines = ["Double-Edge", "Earthquake", "Flamethrower", "Hidden Power",
        "Psychic", "Soft-Boiled", "Stealth Rock", "Substitute", "Swords Dance", "Thunderbolt", "U-turn", "Volt Switch"];
    private const int PrizeMachinePrice = 16;
    private static readonly (string Group, int Price, string[] Moves)[] MachineTiers =
    [
        ("TMs, strong", 28_000, ["Acrobatics", "Body Slam", "Bulk Up", "Counter", "Detect", "Endure", "Facade",
            "Flash Cannon", "Giga Drain", "Ice Beam", "Leech Life", "Poison Jab", "Psyshock", "Rest", "Rock Polish",
            "Skill Swap", "Swagger", "Thunder", "Thunder Wave", "Toxic", "Tri Attack", "Whirlwind", "X-Scissor"]),
        ("TMs, useful", 19_000, ["Brine", "Bulldoze", "Bullet Seed", "Dynamic Punch", "Fling", "Giga Impact",
            "Gyro Ball", "Hyper Beam", "Retaliate", "Rock Slide", "Rock Tomb", "Secret Power", "Sleep Talk",
            "Sunny Day", "Venoshock", "Zap Cannon"]),

    ];
    // Weeks start on Monday at 00:00 UTC, counted from this Monday, so every app and server picks the same stock.
    private static readonly DateTimeOffset FirstWeek = new(2024, 1, 1, 0, 0, 0, TimeSpan.Zero);

    private static readonly Lazy<Dictionary<string, (string Shop, string? Group, string Label, int Price)>> Products = new(() =>
    {
        var products = new Dictionary<string, (string Shop, string? Group, string Label, int Price)>(StringComparer.Ordinal);
        foreach (var (shop, group, items) in Shelves)
        foreach (var (name, price) in items)
            products.Add($"mart:{JourneyBag.Key(name)}", (shop, group, name, price));
        static string Plain(string move) => new(move.ToLowerInvariant().Where(char.IsAsciiLetterLower).ToArray());
        var tiers = MachineTiers.SelectMany(tier => tier.Moves.Select(move => (Move: Plain(move), tier.Group, tier.Price)))
            .ToDictionary(tier => tier.Move, tier => (tier.Group, tier.Price));
        var prizes = PrizeMachines.Select(Plain).ToHashSet(StringComparer.Ordinal);
        foreach (var move in JourneyBag.Catalog())
        {
            var name = JourneyBag.MoveName(move);
            products.Add($"tm:{move}", prizes.Contains(Plain(name)) ? (Prizes, null, name, PrizeMachinePrice)
                : tiers.TryGetValue(Plain(name), out var tier) ? ("tm", tier.Group, name, tier.Price) : ("tm", null, name, MachinePrice));
        }
        return products;
    });

    /// The week [now] falls in, counted from FirstWeek.
    private static long Week(DateTimeOffset now) => (long)Math.Floor((now - FirstWeek).TotalDays / 7);

    /// The rotating items (wallet keys) in stock in the week holding [now]: from each group, the 3 (for a group of
    /// 12 or more) or 2 items that rank first for that week. The same on every device and server.
    public static IReadOnlySet<string> Rotation(DateTimeOffset now)
    {
        var week = Week(now);
        return Products.Value.Where(p => p.Value.Group is not null).GroupBy(p => (p.Value.Shop, p.Value.Group))
            .SelectMany(group => group.OrderBy(p => Rank(week, p.Key)).ThenBy(p => p.Key, StringComparer.Ordinal)
                .Take(group.Count() >= 12 ? 3 : 2))
            .Select(p => p.Key).ToHashSet(StringComparer.Ordinal);
    }

    /// When the week holding [now] ends and the rotating stock changes.
    public static DateTimeOffset NextRotation(DateTimeOffset now) => FirstWeek.AddDays(7 * (Week(now) + 1));

    /// Which counter sells [key] and its rotation group (null for an item always in stock); null if none sells it.
    public static (string Shop, string? Group)? Counter(string key) =>
        Products.Value.TryGetValue(key, out var product) ? (product.Shop, product.Group) : null;

    /// Whether [key] is a Battle Dome prize, bought with Battle Points.
    public static bool IsPrize(string key) => Counter(key)?.Shop == Prizes;

    /// Whether [key] is for sale in the week holding [now]: anything outside a rotation always is.
    public static bool InStock(string key, DateTimeOffset now) =>
        Counter(key)?.Group is null || Rotation(now).Contains(key);

    /// The Premier Balls a Poké Mart sale of [count] of [key] comes with: one for every ten balls.
    public static int PremierBalls(string key, int count) =>
        key != "mart:premier ball" && key.EndsWith(" ball", StringComparison.Ordinal) && Counter(key)?.Shop == "mart" ? count / 10 : 0;

    private static ulong Rank(long week, string key) =>
        BitConverter.ToUInt64(Sha256.HashData(Encoding.UTF8.GetBytes($"{week}:{key}")));
    private static readonly (string Id, string Label, int Price)[] Costumes =
    [
        ("adventurer", "Adventurer Set", 1_500),
        ("martial-arts", "Martial Arts Set", 1_500),
        ("champions-cape", "Champion's Cape", 2_500),
        ("golden-spikes", "Golden Spikes", 1_000),
    ];

    private readonly string file = Path.Combine(paths.Root, "accounts",
        account == "local" || account.Length is > 0 and <= 32 && account.All(char.IsAsciiDigit)
            ? account : throw new JourneysException("Invalid trainer account."), "economy.json");

    /// The shared bag's key for an item name as a game spells it (the part after "mart:").
    public static string BagKey(string name) => JourneyBag.Key(name);

    public static IEnumerable<(string Key, string Label, int Price, int Limit)> Catalog() =>
        Products.Value.Select(p => (p.Key, p.Value.Label, p.Value.Price, 999))
            .Concat(Costumes.Select(p => ($"costume:{p.Id}", p.Label, p.Price, 1)));

    public EconomyWallet Export()
    {
        using var lease = Lock();
        var library = JourneyLibrary.Load(paths);
        var state = Load(library);
        Seed(state, library);
        if (state.Funds is not null) ImportMachines(state, library);
        var items = new Dictionary<string, int>();
        if (state.Funds is { } funds)
            foreach (var (key, count) in funds.Items.Where(p => p.Value > 0)) items[$"mart:{key}"] = count;
        foreach (var (move, count) in state.Machines.Where(p => p.Value > 0)) items[$"tm:{move}"] = count;
        foreach (var id in state.Costumes) items[$"costume:{id}"] = 1;
        return new EconomyWallet(state.Funds is not null, state.Funds?.Money ?? 0, items);
    }

    public void Import(EconomyWallet wallet)
    {
        using var lease = Lock();
        if (wallet.Money is < 0 or > MaxBalance || wallet.Items is null)
            throw new JourneysException("The wallet money or items are invalid.");
        var items = new Dictionary<string, int>();
        var machines = new Dictionary<int, int>();
        var costumes = new HashSet<string>();
        foreach (var (key, count) in wallet.Items)
        {
            if (count < 0 || key.StartsWith("costume:", StringComparison.Ordinal) && count > 1)
                throw new JourneysException($"Invalid wallet count for '{key}'.");
            // An older spelling of a renamed item joins its current key.
            if (key.StartsWith("mart:", StringComparison.Ordinal) && JourneyBag.Key(key[5..]) is var item && JourneyBag.IsItemKey(item))
            {
                if (count > 0) items[item] = Math.Min(999, items.GetValueOrDefault(item) + count);
            }
            else if (key.StartsWith("tm:", StringComparison.Ordinal) && int.TryParse(key.AsSpan(3), out var move)
                     && key == $"tm:{move}" && JourneyBag.Catalog().Contains(move))
            {
                if (count > 0) machines[move] = count;
            }
            else if (key.StartsWith("costume:", StringComparison.Ordinal) && Costumes.Any(p => p.Id == key[8..]))
            {
                if (count > 0) costumes.Add(key[8..]);
            }
            // A key from a newer server stays on the server; refusing the whole wallet would stop every sync.
            else Console.Error.WriteLine($"Skipped unknown wallet key '{key}'.");
        }
        // Save baselines still describe the last read of each journey.
        var state = JsonFile.Read<EconomyData>(file) ?? new EconomyData();
        state.Funds = new JourneyFunds(wallet.Money, items);
        state.Machines = machines;
        state.Costumes = costumes;
        state.ImportedMachines = true;
        state.PendingMachines = [];
        JsonFile.Write(file, state);
    }

    public ShopView Shop(string shop, string? action = null, string? item = null, int quantity = 0)
    {
        using var lease = Lock();
        var library = JourneyLibrary.Load(paths);
        var state = Load(library);
        Seed(state, library);
        if (state.Funds is not null) ImportMachines(state, library);
        var funds = state.Funds ?? new JourneyFunds(0, []);
        var rotation = Rotation(DateTimeOffset.UtcNow);
        bool Stocked(string key) => Products.Value[key].Group is null || rotation.Contains(key);
        var stock = shop switch
        {
            _ when Counters.Contains(shop) => Products.Value.Where(p => p.Value.Shop == shop && Stocked(p.Key))
                .Select(p => new ShopItem(p.Key[5..], p.Value.Label, p.Value.Price, funds.Items.GetValueOrDefault(p.Key[5..]), 999))
                .ToList(),
            "tm" => JourneyBag.Catalog().Where(move => Products.Value[$"tm:{move}"].Shop == "tm" && Stocked($"tm:{move}")).Select(move => new ShopItem(move.ToString(),
                JourneyBag.MoveName(move), Products.Value[$"tm:{move}"].Price, state.Machines.GetValueOrDefault(move), 999)).ToList(),
            "costumes" => Costumes.Select(p => new ShopItem(p.Id, p.Label, p.Price,
                state.Costumes.Contains(p.Id) ? 1 : 0, 1)).ToList(),
            _ => throw new JourneysException("This shop is unavailable."),
        };

        if (action is null)
            return View();
        if (state.Funds is null)
            throw new JourneysException("Save in an official journey to bring your money and bag to the island.");
        if (quantity is < 1 or > 99)
            throw new JourneysException("Choose between 1 and 99 items.");
        var product = stock.Find(p => p.Id == item) ?? throw new JourneysException("That item is not in stock.");
        var balance = funds.Money;
        if (action == "buy")
        {
            if (shop == "costumes" && product.Owned > 0)
                throw new JourneysException("That costume is already in your wardrobe.");
            if (product.Owned + quantity > product.Limit)
                throw new JourneysException("You already have as many of that item as you can carry.");
            var cost = product.Price * quantity;
            if (cost > balance) throw new JourneysException("You don't have enough Pokéyen.");
            balance -= cost;
            if (shop == "tm") state.Machines[int.Parse(product.Id)] = product.Owned + quantity;
            else if (shop == "costumes") state.Costumes.Add(product.Id);
            else
            {
                funds.Items[product.Id] = product.Owned + quantity;
                if (PremierBalls($"mart:{product.Id}", quantity) is > 0 and var premier)
                    funds.Items["premier ball"] = Math.Min(999, funds.Items.GetValueOrDefault("premier ball") + premier);
            }
            stock[stock.IndexOf(product)] = product with { Owned = product.Owned + quantity };
        }
        else if (shop == "mart" && action == "sell")
        {
            if (product.Owned < quantity) throw new JourneysException("You don't have that many to sell.");
            var proceeds = product.Price / 2 * quantity;
            if (balance + proceeds > MaxBalance) throw new JourneysException("Your wallet is full.");
            balance += proceeds;
            var remaining = product.Owned - quantity;
            if (remaining == 0) funds.Items.Remove(product.Id);
            else funds.Items[product.Id] = remaining;
            stock[stock.IndexOf(product)] = product with { Owned = remaining };
        }
        else
        {
            throw new JourneysException("This shop cannot make that trade.");
        }
        funds = state.Funds = funds with { Money = balance };
        JsonFile.Write(file, state);
        return View();

        ShopView View()
        {
            var bag = new Dictionary<string, int>(funds.Items);
            foreach (var (move, count) in state.Machines)
                bag[$"TM {JourneyBag.MoveName(move)}"] = count;
            return new ShopView(funds.Money, state.Funds != null, stock, bag);
        }
    }

    public string Sync(string journeyId, bool entering, bool canWrite = false)
    {
        using var lease = Lock();
        var library = JourneyLibrary.Load(paths);
        var entry = library.Journey(journeyId);
        if (entry.Kind != JourneyKind.Official) return "ignored";
        GameLock.EnsureClosed(paths, journeyId);
        var save = LoadPlayable(entry);
        if (save is null) return "unsaved";
        var state = Load(library);
        var bag = new JourneyBag(save);
        var current = bag.Read();
        if (state.Funds is null)
            state.Funds = new JourneyFunds(current.Money, new(current.Items));
        ImportMachines(state, library);
        var machines = bag.ReadMachines();
        if (state.LastMachines.TryGetValue(journeyId, out var priorMachines))
            AddChanges(state.Machines, priorMachines, machines);
        else
            KeepLargerStacks(state.Machines, machines);
        state.LastMachines[journeyId] = machines;

        if (state.LastRead.TryGetValue(journeyId, out var former))
        {
            AddChanges(state.Funds.Items, former.Items, current.Items);
            var balance = Math.Clamp(state.Funds.Money + current.Money - former.Money, 0, MaxBalance);
            state.Funds = state.Funds with { Money = balance };
        }
        else
        {
            // On the first visit, keep any items already in this journey's bag without adding its starting money.
            KeepLargerStacks(state.Funds.Items, current.Items);
        }
        state.LastRead[journeyId] = current;

        if (!entering || !bag.Apply(state.Funds, state.Machines))
        {
            JsonFile.Write(file, state);
            return "unchanged";
        }
        if (!canWrite)
        {
            JsonFile.Write(file, state);
            return "pending";
        }

        // Journal the intended bytes before updating the save. On retry we can distinguish a completed write
        // from an interrupted one without charging for or delivering a TM twice.
        var bytes = save.Write();
        var written = new JourneyBag(save);
        state.Writing = new EconomyWrite(journeyId, Convert.ToHexString(Sha256.HashData(bytes.Span)),
            written.Read(), Machines: written.ReadMachines());
        JsonFile.Write(file, state);
        SaveBridge.Backup(paths, journeyId, entry.SavePath, "economy");
        FileOps.WriteAllBytesAtomic(entry.SavePath, bytes.Span);
        FinishWrite(state);
        JsonFile.Write(file, state);
        return "changed";
    }

    private static void AddChanges<TKey>(Dictionary<TKey, int> global, Dictionary<TKey, int> former,
        Dictionary<TKey, int> current) where TKey : notnull
    {
        foreach (var key in former.Keys.Union(current.Keys))
        {
            var delta = current.GetValueOrDefault(key) - former.GetValueOrDefault(key);
            if (delta == 0) continue;
            var count = (int)Math.Clamp((long)global.GetValueOrDefault(key) + delta, 0, int.MaxValue);
            if (count == 0) global.Remove(key);
            else global[key] = count;
        }
    }

    private static void KeepLargerStacks<TKey>(Dictionary<TKey, int> shared, Dictionary<TKey, int> existing)
        where TKey : notnull
    {
        foreach (var (key, count) in existing)
            shared[key] = Math.Max(shared.GetValueOrDefault(key), count);
    }

    private void ImportMachines(EconomyData state, JourneyLibrary library)
    {
        var updated = false;
        if (!state.ImportedMachines)
        {
            // Import native TMs once. Record each save's baseline so a stale copy doesn't restore a spent TM.
            foreach (var (id, entry) in library.Journeys)
            {
                if (GameLock.IsRunning(paths, id) || LoadPlayable(entry) is not { } save) continue;
                var machines = new JourneyBag(save).ReadMachines();
                KeepLargerStacks(state.Machines, machines);
                state.LastMachines[id] = machines;
            }
            state.ImportedMachines = true;
            updated = true;
        }
        foreach (var (id, pending) in state.PendingMachines.ToArray())
        {
            if (!library.Journeys.TryGetValue(id, out var entry) || GameLock.IsRunning(paths, id) ||
                LoadPlayable(entry) is not { } save) continue;
            var game = new JourneyBag(save);
            if (!state.LastMachines.ContainsKey(id))
            {
                var existing = game.ReadMachines();
                KeepLargerStacks(state.Machines, existing);
                state.LastMachines[id] = existing;
            }
            var moves = game.Machines().ToDictionary(tm => tm.Item, tm => tm.Move);
            foreach (var (item, count) in pending.ToArray())
            {
                if (!moves.TryGetValue(item, out var move)) continue;
                state.Machines[move] = (int)Math.Min((long)state.Machines.GetValueOrDefault(move) + count, int.MaxValue);
                pending.Remove(item);
                updated = true;
            }
            if (pending.Count == 0) state.PendingMachines.Remove(id);
        }
        if (updated) JsonFile.Write(file, state);
    }

    private void Seed(EconomyData state, JourneyLibrary library)
    {
        if (state.Funds is not null) return;
        foreach (var (id, entry) in library.Journeys.Where(p => p.Value.Kind == JourneyKind.Official)
                     .OrderByDescending(p => File.GetLastWriteTimeUtc(p.Value.SavePath)))
        {
            if (GameLock.IsRunning(paths, id) || LoadPlayable(entry) is not { } save) continue;
            var funds = new JourneyBag(save).Read();
            state.Funds = new JourneyFunds(funds.Money, new(funds.Items));
            state.LastRead[id] = funds;
            JsonFile.Write(file, state);
            return;
        }
    }

    private static SaveFile? LoadPlayable(JourneyEntry entry) =>
        entry.Kind == JourneyKind.Official && File.Exists(entry.SavePath) &&
        SaveUtil.TryGetSaveFile(entry.SavePath, out var save) && save.Generation is >= 1 and <= 7 &&
        save.ChecksumsValid && !string.IsNullOrWhiteSpace(save.OT) ? save : null;

    private EconomyData Load(JourneyLibrary library)
    {
        var state = JsonFile.Read<EconomyData>(file) ?? new EconomyData();
        state.LastRead ??= [];
        state.Machines ??= [];
        state.Costumes ??= [];
        state.LastMachines ??= [];
        state.PendingMachines ??= [];
        // Items an older version keyed by an older game's spelling join the item's current key (JourneyBag.Key), once.
        var renamed = Rekey(state);
        if (state.Writing is not { } writing)
        {
            if (renamed) JsonFile.Write(file, state);
            return state;
        }
        if (library.Journeys.TryGetValue(writing.Journey, out var entry) && File.Exists(entry.SavePath) &&
            Convert.ToHexString(Sha256.HashData(File.ReadAllBytes(entry.SavePath))) == writing.Digest)
            FinishWrite(state);
        else
            state.Writing = null;
        JsonFile.Write(file, state);
        return state;
    }

    /// Every item key in [state] as JourneyBag.Key spells it now, two spellings of one item added together (the wallet's
    /// at most 999). Answers whether anything changed.
    private static bool Rekey(EconomyData state)
    {
        var changed = false;
        Dictionary<string, int> Merge(Dictionary<string, int> items, int most)
        {
            if (items.Keys.All(key => JourneyBag.Key(key) == key)) return items;
            changed = true;
            var merged = new Dictionary<string, int>();
            foreach (var (key, count) in items)
            {
                var current = JourneyBag.Key(key);
                merged[current] = (int)Math.Min((long)merged.GetValueOrDefault(current) + count, most);
            }
            return merged;
        }
        if (state.Funds is { } funds) state.Funds = funds with { Items = Merge(funds.Items, 999) };
        foreach (var journey in state.LastRead.Keys.ToList())
            state.LastRead[journey] = state.LastRead[journey] with { Items = Merge(state.LastRead[journey].Items, int.MaxValue) };
        if (state.Writing is { } writing) state.Writing = writing with { Funds = writing.Funds with { Items = Merge(writing.Funds.Items, int.MaxValue) } };
        return changed;
    }

    private static void FinishWrite(EconomyData state)
    {
        var writing = state.Writing!;
        state.LastRead[writing.Journey] = writing.Funds;
        if (writing.Machines is not null) state.LastMachines[writing.Journey] = writing.Machines;
        if (writing.PendingMachines is { } pending)
        {
            if (pending.Count == 0) state.PendingMachines.Remove(writing.Journey);
            else state.PendingMachines[writing.Journey] = pending;
        }
        state.Writing = null;
    }

    private FileStream Lock()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var elapsed = Stopwatch.StartNew();
        while (true)
        {
            try { return File.Open(file + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException) when (elapsed.ElapsedMilliseconds < 2_000) { Thread.Sleep(25); }
        }
    }
}
