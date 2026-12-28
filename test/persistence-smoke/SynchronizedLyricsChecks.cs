using FoliaLyrics;
using TagLib.Id3v2;

// Exercise real ID3 serialization with synthetic metadata only, without opening any user media.
internal static class SynchronizedLyricsChecks
{
    internal static void Run(Action<bool, string> check)
    {
        static SynchronisedLyricsFrame Frame(params SynchedText[] parts) => new("", "eng", SynchedTextType.Lyrics, TagLib.StringType.UTF8)
        {
            Format = TimestampFormat.AbsoluteMilliseconds, Text = parts
        };
        var tag = new Tag();
        var frames = Frame(new SynchedText(50, "frames"));
        frames.Format = TimestampFormat.AbsoluteMpegFrames;
        tag.AddFrame(frames);
        var other = Frame(new SynchedText(1, "event"));
        other.Type = SynchedTextType.Events;
        tag.AddFrame(other);
        check(LyricFiles.EmbeddedLyrics("plain", tag) == "plain", "non-lyrics and frame-number tags leave USLT intact");
        tag.AddFrame(Frame(new(1000, "Hello "), new(1450, "there\r\n"), new(3101, "How "), new(3240, "are "), new(3400, "you\n")));
        var roundTrip = new Tag(tag.Render());
        check(LyricFiles.EmbeddedLyrics("plain", roundTrip) == "[00:01.000]Hello there\n[00:03.101]How are you", "SYLT merges fragments at their first timestamp");
        var timed = "[00:01]a<00:01.01>b";
        check(LyricFiles.EmbeddedLyrics(timed, roundTrip) == timed, "timed text retains its word-level timing");
        tag = new Tag();
        tag.AddFrame(Frame(new(1000, "\nA"), new(2000, "\n\nB"), new(2200, " C")));
        check(LyricFiles.EmbeddedLyrics(null, tag) == "[00:01.000]A\n[00:02.000]B C", "a leading separator starts a new line and blank lines do not inherit time");
        tag = new Tag();
        tag.AddFrame(Frame(new(0, "第一句"), new(6_123_456, "第二句")));
        check(LyricFiles.EmbeddedLyrics(null, tag) == "[00:00.000]第一句\n[102:03.456]第二句", "complete entries retain milliseconds and three-digit minutes");
        tag = new Tag();
        tag.AddFrame(Frame(new SynchedText(0, new string('测', 2_700_000))));
        try { LyricFiles.EmbeddedLyrics(null, tag); throw new Exception("oversized SYLT accepted"); }
        catch (IOException) { check(true, "SYLT enforces the UTF-8 byte limit"); }
    }
}
