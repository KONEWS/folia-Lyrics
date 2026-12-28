using System.Text;
using FoliaLyrics;

// 验证独立编辑的文件边界、覆盖确认、格式兼容及失败后的原文件完整性。
internal static class FiaFileChecks
{
    public static async Task Run(Action<bool, string> check, string root)
    {
        const string content = """
            {"format":"folia-lyricdata","version":1,"custom":{"author":"测试"},"lyrics":{"lines":[
              {"fullText":"甲","startTime":1,"endTime":2,"words":[{"text":"甲","startTime":1,"endTime":2}]},
              {"fullText":"乙","startTime":2,"endTime":3,"words":[]}
            ]}}
            """;
        const string edited = "修改";
        var path = Path.Combine(root, "fixture.FIA");
        var next = content.Replace("甲", edited);
        var name = FiaFiles.SuggestedName(@"..\..\C:\dir\file:stream.FIA");
        check(name == Path.GetFileName(name) && name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 && name.EndsWith(".fia"),
            "FIA file suggestions cannot carry paths or alternate streams");
        check(FiaFiles.SuggestedName("本地歌词.edited.fia") == "本地歌词.edited.fia", "Unicode file names keep one extension");
        FiaFiles.Save(path, content, overwrite: false);
        check(FiaFiles.Read(path) == content && !File.Exists(Path.Combine(root, "library.json")), "standalone FIA preserves metadata without importing");
        static bool Refused(Action action)
        {
            try { action(); return false; }
            catch (Exception e) when (e is InvalidDataException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException) { return true; }
        }
        check(Refused(() => FiaFiles.Save(path, next, overwrite: false)), "a new file cannot overwrite an unconfirmed destination");
        using (File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None))
            check(Refused(() => FiaFiles.Save(path, next, overwrite: true)), "a locked FIA fails cleanly");
        check(FiaFiles.Read(path) == content && !Directory.EnumerateFiles(root, "*.tmp").Any(), "failed FIA writes keep the old file and remove temporary data");
        check(Refused(() => FiaFiles.Save(path + ".txt", content, overwrite: true)), "other extensions cannot be written");
        foreach (var invalid in new[] { "{}", content.Replace("lyricdata", "other"), content.Replace("version\":1", "version\":2"),
            content.Replace("\"text\":", "\"bad\":"), content.Replace("\"endTime\":2", "\"endTime\":1e999"),
            """{"format":"folia-lyricdata","version":1,"lyrics":{"lines":[]}}""" })
            check(Refused(() => FiaFiles.Save(path, invalid, overwrite: true)), "malformed FIA data cannot replace an existing file");
        var large = content.Replace("测试", new string('界', LyricFiles.MaximumTextBytes / 3));
        check(Refused(() => FiaFiles.Save(path, large, overwrite: true)) && FiaFiles.Read(path) == content, "FIA size guard counts UTF-8 bytes");
        var bigPath = Path.Combine(root, "large.fia");
        using (var stream = File.Create(bigPath)) stream.SetLength(LyricFiles.MaximumTextBytes + 1);
        check(Refused(() => FiaFiles.Read(bigPath)), "oversized FIA input is rejected");
        File.WriteAllText(path, content, Encoding.UTF8);
        check(FiaFiles.Read(path) == content, "BOM on input is ignored");
        FiaFiles.Save(path, next, overwrite: true);
        check(LyricFiles.Read(path, "song", "track", "artist").Content == next, "confirmed replacement reopens through the normal lyric importer");
        await MainWindow.CheckFiaDialogs(check, path, content);
    }
}
