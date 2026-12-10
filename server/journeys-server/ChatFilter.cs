using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Row = System.Collections.Generic.Dictionary<string, object?>;

namespace Journeys.Server;

/// Masks common swearing, slurs, sexual words and "kill yourself" in players' chat, global and private, and in
/// message requests, before anything is stored or sent: each word holding one becomes asterisks, letter for letter,
/// so the sender's hub still knows its own message. It sees through capitals, accents, look-alike digits, symbols and
/// Cyrillic letters (sh1t, $hit), stretched letters (fuuuck), and letters split by dots, dashes or stars (f.u.c.k) or
/// spaced out one by one (f u c k). Mild words (damn, hell, crap) are left alone.
///
/// The admin console's Chat page adds words (settings "chat-words", a JSON list) for ways around it that players
/// report: one of 4 letters or more is masked inside other words too, a shorter one only on its own (or with an s).
/// GET /api/admin/chat/words answers { words }; PUT /api/admin/chat/words { words, reason } (audited) replaces them.
static class ChatFilter
{
    /// Masked inside other words too (fucking, bullshit), being in no ordinary ones.
    private static readonly string[] Anywhere =
    [
        "fuck", "fvck", "phuck", "shit", "cunt", "bitch", "biatch", "asshole", "arsehole", "asswipe", "asshat", "dumbass",
        "jackass", "bastard", "dickhead", "cocksucker", "pussy", "whore", "slut", "wank", "twat", "bollocks", "jizz", "porn",
        "nigger", "nigga", "niqqer", "niqqa", "faggot", "retard", "tranny", "wetback", "towelhead", "raghead",
        "molest", "pedophile", "paedophile",
    ];

    /// Masked only as words of their own, or with an s (dicks), since they're inside ordinary words: class, cocktail,
    /// document, Cofagrigus, raccoon, spicy, therapist, grape.
    private static readonly string[] Whole =
    [
        "ass", "asses", "arse", "dick", "cock", "cum", "cumming", "tits", "titty", "titties", "boobs", "prick", "fag",
        "dyke", "spic", "chink", "kike", "gook", "coon", "beaner", "paki", "rape", "raped", "raping", "rapist", "pedo",
        "kys", "fuk", "fukin", "fuking", "fuker", "fck", "fckin", "fcking", "fcker",
    ];

    /// Masked as these words in a row (stretched letters counted once).
    private static readonly string[][] Phrases = new[]
    {
        "kill yourself", "kill yourselves", "kill your self", "kill urself", "kill ur self", "kill yoself",
        "neck yourself", "hang yourself",
    }.Select(phrase => phrase.Split(' ').Select(Collapse).ToArray()).ToArray();

    private static readonly Regex AnywhereMatch = Pattern(Anywhere, whole: false)!;
    private static readonly Regex WholeMatch = Pattern(Whole, whole: true)!;

    /// Characters drawn like letters: digits and symbols (sh1t, $hit, @ss) and Cyrillic letters that look Latin.
    private static readonly Dictionary<char, char> LookAlike = new()
    {
        ['0'] = 'o', ['1'] = 'i', ['!'] = 'i', ['|'] = 'i', ['3'] = 'e', ['4'] = 'a', ['@'] = 'a', ['5'] = 's', ['$'] = 's',
        ['7'] = 't', ['+'] = 't', ['8'] = 'b', ['9'] = 'g',
        ['а'] = 'a', ['е'] = 'e', ['о'] = 'o', ['р'] = 'p', ['с'] = 'c', ['у'] = 'y', ['х'] = 'x', ['і'] = 'i', ['к'] = 'k',
        ['т'] = 't', ['м'] = 'm', ['н'] = 'h', ['в'] = 'b',
    };

    /// The admin console's words, and the patterns made from them, kept until they change.
    private sealed record Added(string Json, Regex? Anywhere, Regex? Whole);
    private static volatile Added added = new("[]", null, null);

    internal const int MaxWords = 500;

    /// [text] with every filtered word masked.
    internal static string Clean(Db db, string text)
    {
        var json = db.Row("SELECT value FROM settings WHERE key = 'chat-words'")?["value"] as string ?? "[]";
        var extra = added;
        if (extra.Json != json)
        {
            var words = JsonSerializer.Deserialize<string[]>(json) ?? [];
            extra = new Added(json, Pattern(words.Where(w => w.Length >= 4), whole: false), Pattern(words.Where(w => w.Length < 4), whole: true));
            added = extra;
        }
        return Mask(text, extra);
    }

    /// The admin console's added words.
    internal static string[] Words(Db db) =>
        db.Row("SELECT value FROM settings WHERE key = 'chat-words'")?["value"] is string json ? JsonSerializer.Deserialize<string[]>(json) ?? [] : [];

    /// A word as the filter reads it ("Sh1t!" is "shit"), or "" without letters.
    internal static string Normal(string word) => string.Concat(Read(word).Select(w => w.Letters));

    private static string Mask(string text, Added extra)
    {
        bool Bad(string letters) => AnywhereMatch.IsMatch(letters) || WholeMatch.IsMatch(letters)
            || extra.Anywhere?.IsMatch(letters) == true || extra.Whole?.IsMatch(letters) == true;
        var words = Read(text);
        var masked = new bool[words.Count];
        for (var i = 0; i < words.Count; i++)
        {
            if (Bad(words[i].Letters)) masked[i] = true;
            // Letters spaced out one by one (f u c k) are read as one word.
            if (words[i].Letters.Length == 1 && (i == 0 || words[i - 1].Letters.Length != 1))
            {
                var run = i;
                while (run < words.Count && words[run].Letters.Length == 1) run++;
                if (run - i >= 3 && Bad(string.Concat(words.Skip(i).Take(run - i).Select(w => w.Letters))))
                    for (var j = i; j < run; j++) masked[j] = true;
            }
            foreach (var phrase in Phrases)
                if (i + phrase.Length <= words.Count && phrase.Select((part, j) => Collapse(words[i + j].Letters) == part).All(same => same))
                    for (var j = 0; j < phrase.Length; j++) masked[i + j] = true;
        }
        if (!masked.Contains(true)) return text;
        var result = new StringBuilder(text.Length);
        var next = 0;
        for (var i = 0; i < words.Count; i++)
        {
            if (!masked[i]) continue;
            result.Append(text, next, words[i].Start - next);
            // One star for each character as the player sees it (a surrogate pair is one).
            for (var c = words[i].Start; c <= words[i].End; c++)
            {
                if (char.IsHighSurrogate(text[c]) && c < words[i].End && char.IsLowSurrogate(text[c + 1])) c++;
                result.Append(char.IsWhiteSpace(text[c]) ? text[c] : '*');
            }
            next = words[i].End + 1;
        }
        return result.Append(text, next, text.Length - next).ToString();
    }

    /// A word of the text: from its first letter to its last (Start and End, indexes into the text), and those
    /// letters as the filter reads them.
    private sealed record Word(int Start, int End, string Letters);

    /// The words of [text]. Spaces and punctuation that ends a word split them; other marks between letters (dots,
    /// dashes, stars, emoji, invisible characters) don't, so f.u.c.k is one word. A ! or | that ends a word isn't an i.
    private static List<Word> Read(string text)
    {
        var words = new List<Word>();
        var letters = new StringBuilder();
        int start = -1, end = -1, kept = 0;
        void Finish()
        {
            if (kept > 0) words.Add(new Word(start, end, letters.ToString(0, kept)));
            letters.Clear();
            start = -1;
            kept = 0;
        }
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (char.IsWhiteSpace(c) || "/\\,;:?()[]{}\"<>=&".Contains(c)) { Finish(); continue; }
            var letter = Letter(c);
            if (letter == '\0') continue;
            if (start < 0) start = i;
            letters.Append(letter);
            if (c is not ('!' or '|')) { kept = letters.Length; end = i; }
        }
        Finish();
        return words;
    }

    /// The plain lower-case letter [c] is read as (é is e, 0 is o), or '\0' for none.
    private static char Letter(char c)
    {
        if (char.IsSurrogate(c)) return '\0';
        var lower = char.ToLowerInvariant(c);
        if (LookAlike.TryGetValue(lower, out var look)) return look;
        var plain = lower.ToString().Normalize(NormalizationForm.FormD)[0];
        return plain is >= 'a' and <= 'z' ? plain : '\0';
    }

    /// Each letter may be stretched (fuuuck); a whole word may end in s.
    private static Regex? Pattern(IEnumerable<string> words, bool whole)
    {
        var parts = words.Select(word => string.Concat(word.Select(c => Regex.Escape(c.ToString()) + "+"))).ToArray();
        if (parts.Length == 0) return null;
        var any = "(?:" + string.Join("|", parts) + ")";
        return new Regex(whole ? "^" + any + "s*$" : any, RegexOptions.CultureInvariant | RegexOptions.Compiled);
    }

    private static string Collapse(string letters)
    {
        var result = new StringBuilder(letters.Length);
        foreach (var c in letters) if (result.Length == 0 || result[^1] != c) result.Append(c);
        return result.ToString();
    }

    internal static void MapAdmin(WebApplication app)
    {
        var api = app.MapGroup("/api/admin/chat");
        api.MapGet("/words", (Db db) => Results.Ok(new { words = Words(db) }));
        api.MapPut("/words", async (HttpRequest request, Db db) =>
        {
            var body = await AdminApi.Body(request, "words");
            var reason = AdminApi.Text(body, "reason");
            if (!body.TryGetProperty("words", out var raw) || raw.ValueKind != JsonValueKind.Array) throw new ApiError("words must be a list.");
            var words = raw.EnumerateArray()
                .Select(w => w.ValueKind == JsonValueKind.String ? Normal(w.GetString()!) : throw new ApiError("Each word must be text."))
                .Where(w => w.Length > 0).Distinct().Order().ToArray();
            if (words.Length > MaxWords || words.Any(w => w.Length is < 2 or > 40))
                throw new ApiError($"Up to {MaxWords} words, each 2 to 40 letters.");
            return Results.Ok(db.Write(() =>
            {
                var before = new Row { ["words"] = Words(db) };
                db.Execute("INSERT INTO settings (key, value) VALUES ('chat-words', $value) ON CONFLICT(key) DO UPDATE SET value = $value",
                    ("value", JsonSerializer.Serialize(words)));
                var after = new Row { ["words"] = words };
                var auditId = db.Audit("chat.words", "server:chat-words", before, after, reason);
                return new { auditId, words };
            }));
        });
    }
}
