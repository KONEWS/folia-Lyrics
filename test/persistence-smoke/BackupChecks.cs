using System.IO.Compression;
using System.Text;
using System.Text.Json;
using FoliaLyrics;

// Use actual temporary files, including a locked destination and an interrupted multi-message transfer.
internal static class BackupChecks
{
    internal static void Run(Action<bool, string> check, string root)
    {
        var dest = Path.Combine(root, "appearance.json");
        var valid = JsonSerializer.SerializeToUtf8Bytes(new { visualizerTunings = new { }, label = new string('x', BackupFile.ChunkBytes + 7) });
        File.WriteAllText(dest, "original");
        void ExpectFailure(Action action)
        {
            try { action(); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException or JsonException or FormatException)
            {
                check(!Directory.EnumerateFiles(root, "*.tmp").Any(), "failure removed staging file");
                return;
            }
            throw new InvalidOperationException("Unexpected backup success");
        }
        void Transfer(string path, byte[] bytes, bool overwrite, string kind = "json")
        {
            using var write = new BackupFile("test", path, kind, bytes.Length, overwrite);
            for (int offset = 0; offset < bytes.Length; offset += BackupFile.ChunkBytes)
                write.Append(offset, Convert.ToBase64String(bytes, offset, Math.Min(BackupFile.ChunkBytes, bytes.Length - offset)));
            write.Commit();
        }

        check(!BackupFile.ValidSize("zip", int.MaxValue) && !BackupFile.ValidSize("other", 100)
            && !BackupFile.ValidSize("json", 0), "reject unbounded transfers");
        ExpectFailure(() => Transfer(dest + ".txt", valid, false));
        ExpectFailure(() => Transfer(dest, valid, false));
        ExpectFailure(() => Transfer(dest, Encoding.UTF8.GetBytes("{"), true));
        ExpectFailure(() => Transfer(dest, Encoding.UTF8.GetBytes("{}"), true));
        ExpectFailure(() => {
            using var write = new BackupFile("test", dest, "json", valid.Length, true);
            write.Append(0, "e30=");
            write.Commit();
        });
        ExpectFailure(() => {
            using var write = new BackupFile("test", dest, "json", valid.Length, true);
            write.Append(1, "e30=");
        });
        using (var write = new BackupFile("test", dest, "json", valid.Length, true))
            write.Append(0, "e30=");
        using (File.Open(dest, FileMode.Open, FileAccess.Read, FileShare.None))
            ExpectFailure(() => Transfer(dest, valid, true));
        check(File.ReadAllText(dest) == "original", "failed writes or cancellation never replace old settings");
        Transfer(dest, valid, true);
        check(File.ReadAllBytes(dest).SequenceEqual(valid), "multi-message JSON saved byte for byte");
        var archivePath = Path.Combine(root, "images.zip");
        using var bytes = new MemoryStream();
        using (var zip = new ZipArchive(bytes, ZipArchiveMode.Create, true))
        {
            zip.CreateEntry("pool.json");
            zip.CreateEntry("meta.json");
            using var image = zip.CreateEntry("images/sample.png").Open();
            image.WriteByte(1);
        }
        Transfer(archivePath, bytes.ToArray(), false, "zip");
        ExpectFailure(() => Transfer(archivePath, valid, true, "zip"));
        check(File.ReadAllBytes(archivePath).SequenceEqual(bytes.ToArray()), "a failed ZIP replacement retains the old file");
    }
}
