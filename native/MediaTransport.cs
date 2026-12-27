// native/MediaTransport.cs
namespace FoliaLyrics;

internal sealed record MediaControlRequest(string RequestId, string SessionId, string SongKey, string Action, double? Position = null);
internal sealed record MediaControlResult(string RequestId, bool Success, string Message);
internal sealed record MediaControlSnapshot(string SessionId, string SongKey, bool Playing, MediaCapabilities Controls);
internal interface IMediaControlTarget
{
    Task<MediaControlSnapshot> Read(CancellationToken token);
    Task<bool> Send(string action, CancellationToken token);
    Task<bool> Seek(TimeSpan position, CancellationToken token);
}

// MediaMonitor exposes time relative to the start. GSMTC expects ticks on the player's original timeline.
internal static class MediaSeekPosition
{
    public static long? Ticks(TimeSpan position, TimeSpan start, TimeSpan end, TimeSpan minimum, TimeSpan maximum)
    {
        if (position < TimeSpan.Zero || start.Ticks > long.MaxValue - position.Ticks || end <= start) return null;
        var absolute = start + position;
        if (absolute > end || maximum > minimum && (absolute < minimum || absolute > maximum)) return null;
        return absolute.Ticks;
    }
}

// Serializes user requests without queueing stale clicks. The player remains the playback-state authority.
internal sealed class MediaTransport(TimeSpan? timeout = null, Action<Exception>? log = null)
{
    private int busy;
    public async Task<MediaControlResult> Execute(MediaControlRequest request, Func<IMediaControlTarget?> resolve,
        Func<bool> isCurrent, CancellationToken lifetime = default)
    {
        MediaControlResult Result(bool success, string message) => new(request.RequestId, success, message);
        var action = request.Action;
        if (action is not ("play" or "pause" or "previous" or "next" or "seek" or "listen")) return Result(false, "未知媒体控制操作。");
        bool Current(MediaControlSnapshot data) => isCurrent() && data.SessionId == request.SessionId && data.SongKey == request.SongKey;
        const string changed = "歌曲或播放器已变化，未执行本次操作。";
        const string unavailable = "当前播放器未开放这项控制，请在音乐软件中操作。";
        if (Interlocked.CompareExchange(ref busy, 1, 0) != 0) return Result(false, "正在等待播放器响应，请稍后再试。");
        try
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(lifetime);
            deadline.CancelAfter(timeout ?? TimeSpan.FromSeconds(5));
            if (!isCurrent() || request.SessionId.Length == 0) return Result(false, "播放器已变化，请确认当前歌曲后重试。");
            var target = resolve();
            if (target is null) return Result(false, "播放器已断开，请在音乐软件中播放歌曲后重试。");
            var snapshot = await target.Read(deadline.Token).WaitAsync(deadline.Token);
            if (!Current(snapshot)) return Result(false, changed);
            if (action is "seek" or "listen")
            {
                if (request.Position is not double seconds || !double.IsFinite(seconds) || seconds < 0 || seconds >= TimeSpan.MaxValue.TotalSeconds)
                    return Result(false, "无效的试听位置。");
                if (!snapshot.Controls.Seek || action == "listen" && !snapshot.Playing && !snapshot.Controls.Play && !snapshot.Controls.Toggle)
                    return Result(false, unavailable);
                deadline.Token.ThrowIfCancellationRequested();
                if (!await target.Seek(TimeSpan.FromSeconds(seconds), deadline.Token).WaitAsync(deadline.Token))
                    return Result(false, "播放器未接受定位，请确认歌曲时长和播放器状态。");
                if (action == "seek") return Result(true, "已发送定位操作。");

                // A seek may resume playback or advance to another song. Never toggle on the pre-seek snapshot.
                if (!isCurrent()) return Result(false, changed);
                snapshot = await target.Read(deadline.Token).WaitAsync(deadline.Token);
                if (!Current(snapshot)) return Result(false, changed);
                action = "play";
            }
            if (action == "play" && snapshot.Playing) return Result(true, "播放器已经在播放。");
            if (action == "pause" && !snapshot.Playing) return Result(true, "播放器已经暂停。");
            var caps = snapshot.Controls;
            var operation = action switch
            {
                "play" when caps.Play => "play", "pause" when caps.Pause => "pause",
                "play" or "pause" when caps.Toggle => "toggle",
                "previous" when caps.Previous => "previous", "next" when caps.Next => "next", _ => ""
            };
            if (operation.Length == 0) return Result(false, unavailable);
            deadline.Token.ThrowIfCancellationRequested();
            var accepted = await target.Send(operation, deadline.Token).WaitAsync(deadline.Token);
            if (!accepted) return Result(false, "播放器未接受操作，请检查播放器状态或在音乐软件中操作。");
            return Result(true, "已发送操作，正在同步播放器状态。");
        }
        catch (OperationCanceledException)
        {
            return Result(false, "未能及时确认播放器响应，请查看实际状态后再操作。");
        }
        catch (Exception error)
        {
            log?.Invoke(error);
            return Result(false, "无法控制当前播放器，请确认音乐软件仍在运行。");
        }
        finally { Volatile.Write(ref busy, 0); }
    }
}
