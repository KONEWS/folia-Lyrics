using FoliaLyrics;

// Verify the editor's relative positions and two-step audition without changing a real player's state.
internal static class SeekChecks
{
    public static async Task Run(Action<bool, string> check)
    {
        var transport = new MediaTransport();
        var active = true;
        var target = new FakeTarget { Playing = false, Caps = new(true, true, true, true, true, true) };
        Task<MediaControlResult> Run(string action, double? position = 2.125) =>
            transport.Execute(new(Guid.NewGuid().ToString(), "session-a", "song-a", action, position), () => target, () => active);

        foreach (var value in new double?[] { null, -1, double.PositiveInfinity, double.NaN, double.MaxValue })
            check(!(await Run("seek", value)).Success && target.Sent.Count == 0, $"reject invalid position {value}");
        target.Caps = target.Caps with { Seek = false };
        check(!(await Run("seek")).Success && target.Sent.Count == 0, "seek requires fresh player capability");
        target.Caps = target.Caps with { Seek = true, Play = false, Toggle = false };
        check(!(await Run("listen")).Success && target.Sent.Count == 0, "unsupported audition leaves a paused player untouched");
        check((await Run("seek")).Success && target.Sent.SequenceEqual(["seek"]) && target.LastPosition == TimeSpan.FromMilliseconds(2125),
            "editor seeks precisely without resuming");
        target.Sent.Clear();
        target.Caps = target.Caps with { Play = true, Toggle = true };
        check((await Run("listen")).Success && target.Sent.SequenceEqual(["seek", "play"]), "audition starts after a successful seek");
        target.Sent.Clear();
        target.Accepted = false;
        check(!(await Run("listen")).Success && target.Sent.SequenceEqual(["seek"]), "a rejected seek never starts playback");
        target.Sent.Clear();
        target.Accepted = true;
        target.Caps = target.Caps with { Play = false };
        check((await Run("listen")).Success && target.Sent.SequenceEqual(["seek", "toggle"]), "toggle fallback starts paused playback");
        target.Sent.Clear();
        target.OnSeek = _ => { target.Playing = true; return Task.FromResult(true); };
        check((await Run("listen")).Success && target.Sent.SequenceEqual(["seek"]), "automatic resume after seeking never toggles back to pause");
        target.Sent.Clear();
        target.Playing = false;
        target.OnSeek = _ => { target.Key = "song-b"; return Task.FromResult(true); };
        check(!(await Run("listen")).Success && target.Sent.SequenceEqual(["seek"]), "seek cannot trigger playback of a different song");
        target.Sent.Clear();
        target.Key = "song-a";
        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        target.OnSeek = _ => gate.Task;
        var listening = Run("listen");
        check(!(await Run("seek")).Success && target.Sent.SequenceEqual(["seek"]), "audition and seek share the transport lock");
        active = false;
        gate.SetResult(true);
        check(!(await listening).Success && target.Sent.SequenceEqual(["seek"]), "a changed media source prevents resume after seek");
        target.Sent.Clear();
        active = true;
        transport = new MediaTransport(TimeSpan.FromMilliseconds(100));
        target.OnSeek = _ => new TaskCompletionSource<bool>().Task;
        check(!(await Run("listen")).Success && target.Sent.SequenceEqual(["seek"]), "unresponsive seek is bounded by the transport deadline");

        static TimeSpan S(double seconds) => TimeSpan.FromSeconds(seconds);
        check(MediaSeekPosition.Ticks(S(2.125), S(5), S(25), S(7), S(23)) == S(7.125).Ticks,
            "restore the timeline origin before dispatching 100 ns ticks");
        check(MediaSeekPosition.Ticks(S(0), S(5), S(25), S(7), S(23)) is null
            && MediaSeekPosition.Ticks(S(19), S(5), S(25), S(7), S(23)) is null
            && MediaSeekPosition.Ticks(S(22), S(5), S(25), S(0), S(0)) is null
            && MediaSeekPosition.Ticks(S(2), TimeSpan.MaxValue - S(1), TimeSpan.MaxValue, S(0), S(0)) is null,
            "respect player seek limits, track duration and timeline overflow");
        check(MediaSeekPosition.Ticks(S(3), S(5), S(25), S(0), S(0)) == S(8).Ticks,
            "accept players that only report their start and end times");
    }
}
