using System.Text;
using System.Text.RegularExpressions;

// native/Online/OnlineLyrics.cs: Explicit cross-provider facade; UI never sees raw service responses.
namespace FoliaLyrics;
internal sealed partial class OnlineLyrics : IDisposable
{
    private readonly OnlineHttp? http;
    private readonly IOnlineLyricProvider[] providers;
    private readonly TimeSpan priorityWindow = TimeSpan.FromMilliseconds(750);
    public static readonly string[] ProviderIds = ["qq", "kugou", "netease", "lrclib"];
    internal const int PriorityPolicyVersion = 2;
    // Provider text is untrusted and can reach 4 MB: bounded patterns plus a match timeout keep a hostile response from monopolizing a worker.
    private static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(250);
    // A synchronized-lyric tag such as [mm:ss.xx] (LRC/KRC) or [start,duration] (YRC); only the text after the numbers is capped, so ordinary tags match as before.
    private static readonly Regex TimestampTag = new(@"\[(?>\d+)[:,](?>\d+)[^\]\r\n]{0,64}\]", RegexOptions.None, MatchTimeout);
    private static readonly Regex HexPayload = new("^[0-9a-fA-F]+$", RegexOptions.None, MatchTimeout);
    public OnlineLyrics(OnlineHttp? transport = null)
    { http = transport ?? new(); providers = [new QqLyricProvider(http), new KugouLyricProvider(http), new NeteaseLyricProvider(http), new LrclibLyricProvider(http)]; }
    internal OnlineLyrics(IOnlineLyricProvider[] providers, TimeSpan priorityWindow)
    {
        if (priorityWindow < TimeSpan.Zero || priorityWindow.TotalMilliseconds > uint.MaxValue - 1) throw new ArgumentOutOfRangeException(nameof(priorityWindow));
        this.providers = providers.ToArray(); this.priorityWindow = priorityWindow;
    }
    public async Task<OnlineSearchResult> Search(LyricQuery query, string[] enabled, CancellationToken token)
    {
        var work = CancellationTokenSource.CreateLinkedTokenSource(token);
        var pages = StartSearch(query, enabled, work.Token);
        try { return await Complete(pages, query, token); }
        finally { CancelAndObserve(work, pages); }
    }
    // Search all enabled sources together, but prefer QQ for automatic matches as each page is ready.
    // Give preferred sources one shared grace window, then try ready pages in priority order without changing an accepted match.
    public async Task<OnlineSearchResult> SearchProgressive(LyricQuery query, string[] enabled, CancellationToken token, Func<LyricCandidate[], Task<bool>> tryPage)
    {
        var work = CancellationTokenSource.CreateLinkedTokenSource(token);
        var pages = StartSearch(query, enabled, work.Token);
        using var clock = CancellationTokenSource.CreateLinkedTokenSource(token);
        var deadline = Task.Delay(priorityWindow, clock.Token);
        Task<bool>? attempt = null;
        try
        {
            var remaining = pages.ToList();
            while (remaining.Count > 0)
            {
                token.ThrowIfCancellationRequested();
                var preferred = remaining[0];
                if (!preferred.IsCompleted && !deadline.IsCompleted) await Task.WhenAny(preferred, deadline).WaitAsync(token);
                var ready = remaining.FirstOrDefault(page => page.IsCompleted);
                if (ready is null)
                {
                    await Task.WhenAny(remaining).WaitAsync(token);
                    ready = remaining.First(page => page.IsCompleted);
                }
                var page = await ready.WaitAsync(token); token.ThrowIfCancellationRequested();
                remaining.Remove(ready);
                var ranked = page.Candidates.Select(c => Rank(c, query)).DistinctBy(c => c.Key).OrderByDescending(c => c.Score).ThenByDescending(c => c.Similarity).ToArray();
                attempt = tryPage(ranked);
                if (await attempt.WaitAsync(token)) break;
            }
            clock.Cancel();
            return await Complete(pages, query, token);
        }
        finally
        {
            clock.Cancel(); CancelAndObserve(work, pages);
            if (attempt is not null) _ = attempt.ContinueWith(completed => { _ = completed.Exception; }, CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        }
    }
    // Cancellation must return promptly even if a provider ignores it; observe every eventual result and release its token source afterwards.
    private static void CancelAndObserve(CancellationTokenSource work, Task<SearchPage>[] pages)
    {
        if (pages.Any(page => !page.IsCompleted)) work.Cancel();
        _ = Task.WhenAll(pages).ContinueWith(completed => { _ = completed.Exception; work.Dispose(); }, CancellationToken.None,
            TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
    }
    private readonly record struct SearchPage(LyricCandidate[] Candidates, string Error);
    private Task<SearchPage>[] StartSearch(LyricQuery query, string[] enabled, CancellationToken token, TimeSpan? timeout = null,
        Action<string, Task<SearchPage>>? started = null) => providers
        .Where(p => enabled.Contains(p.Id)).OrderBy(p => Array.IndexOf(ProviderIds, p.Id)).Select(p =>
        {
            var page = SearchProvider(p, query, token, timeout);
            started?.Invoke(p.Id, page); return page;
        }).ToArray();

    // A provider that ignores cancellation still has a bounded search; its eventual failure is always observed.
    private static async Task<SearchPage> SearchProvider(IOnlineLyricProvider provider, LyricQuery query, CancellationToken token, TimeSpan? timeout)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        if (timeout is { } limit) deadline.CancelAfter(limit);
        var request = Task.Run(() => provider.Search(query, deadline.Token), deadline.Token);
        try { return new SearchPage(await request.WaitAsync(deadline.Token).ConfigureAwait(false), ""); }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception e) { return new SearchPage([], $"{provider.Name}：{(e is OperationCanceledException ? "请求超时" : e.Message)}"); }
        finally
        {
            deadline.Cancel();
            _ = request.ContinueWith(completed => { _ = completed.Exception; }, CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        }
    }
    private static async Task<OnlineSearchResult> Complete(Task<SearchPage>[] work, LyricQuery query, CancellationToken token, int limit = 40)
    {
        var pages = await Task.WhenAll(work).WaitAsync(token);
        token.ThrowIfCancellationRequested();
        return MergePages(pages, query, limit);
    }
    private static OnlineSearchResult MergePages(IEnumerable<SearchPage> pages, LyricQuery query, int limit = 40)
    {
        var snapshot = pages.ToArray();
        var candidates = OrderCandidates(snapshot.SelectMany(p => p.Candidates).Select(c => Rank(c, query)).DistinctBy(c => c.Key)).Take(limit).ToArray();
        return new(candidates, snapshot.Where(p => p.Error.Length > 0).Select(p => p.Error).ToArray());
    }
    // Keep the requested source preference in the chooser; score still ranks versions within each source without changing eligibility.
    internal static IOrderedEnumerable<LyricCandidate> OrderCandidates(IEnumerable<LyricCandidate> candidates) => candidates
        .OrderBy(c => Array.IndexOf(ProviderIds, c.Provider)).ThenByDescending(c => c.Score).ThenByDescending(c => c.Similarity);
    public Task<Lyrics?> Fetch(LyricCandidate candidate, Song song, CancellationToken token) => Task.Run(async () =>
    {
        var provider = providers.First(p => p.Id == candidate.Provider);
        // Provider decoding and response parsing may be substantial; keep them off the host's UI context.
        var result = await provider.Fetch(candidate, song, token).ConfigureAwait(false); token.ThrowIfCancellationRequested();
        if (result is null) return null;
        try
        {
            if (result.Format == "qq-qrc") return result.Content.Length > 16 && HexPayload.IsMatch(result.Content) ? result : null;
            if (!TimestampTag.IsMatch(result.Content)) return null;
        }
        catch (RegexMatchTimeoutException) { return null; } // A response that cannot be validated in time is treated as "not a lyric".
        return result;
    }, token);
    public static string Normalize(string value) => Regex.Replace(value.Normalize(NormalizationForm.FormKC).ToLowerInvariant(), @"[^\p{L}\p{N}]", "");
    internal static LyricCandidate Rank(LyricCandidate c, LyricQuery q)
    {
        var title = Normalize(q.Title); var artist = Normalize(q.Artist); var album = Normalize(q.Album);
        var candidateTitle = Normalize(c.Title); var candidateArtist = Normalize(c.Artist);
        var titleMatch = title.Length > 0 && title == candidateTitle;
        var artistMatch = artist.Length > 0 && artist == candidateArtist;
        var albumMatch = album.Length > 0 && album == Normalize(c.Album);
        var durationMatch = q.Duration > 0 && c.Duration > 0 && Math.Abs(c.Duration - q.Duration) <= 2;
        var eligible = titleMatch && artistMatch && c.Available && (durationMatch || q.Duration <= 0 && albumMatch);
        var score = (titleMatch ? 45 : 0) + (artistMatch ? 30 : 0) + (durationMatch ? 15 : 0) + (albumMatch ? 8 : 0) + (c.Available ? 2 : 0);
        // Break ties within a source without inflating the exact-match score or changing eligibility or cache identities.
        var similarity = 45 * TextSimilarity(title, candidateTitle) + 30 * TextSimilarity(artist, candidateArtist);
        return c with { Score = score, AutoEligible = eligible, Similarity = similarity };
    }
    // Compare normalized CJK characters individually and alphabetic runs as adjacent pairs, so anagrams lose their advantage.
    private static double TextSimilarity(string a, string b)
    {
        if (a.Length == 0 || b.Length == 0) return 0;
        if (a == b) return 1;
        if (a.Length > 512 || b.Length > 512) return 0; // Bound the extra work on untrusted provider metadata.
        var left = Parts(a); var right = Parts(b);
        var common = left.Count(right.Contains);
        return (double)common / (left.Count + right.Count - common);

        static HashSet<int> Parts(string value)
        {
            static bool Syllable(char ch) => ch is >= '\u3040' and <= '\u30ff' or >= '\u3400' and <= '\u9fff'
                or >= '\uac00' and <= '\ud7af' or >= '\uf900' and <= '\ufaff';
            var result = new HashSet<int>();
            for (var i = 0; i < value.Length; i++)
            {
                var ch = value[i];
                if (Syllable(ch)) result.Add(ch);
                else if (i + 1 < value.Length && !Syllable(value[i + 1])) result.Add((ch << 16) | value[i + 1]);
                else if (i == 0 || Syllable(value[i - 1])) result.Add(ch);
            }
            return result;
        }
    }
    public void Dispose() => http?.Dispose();
}
