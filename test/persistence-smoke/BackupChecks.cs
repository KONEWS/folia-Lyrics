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
        byte[] Archive(bool includeImage)
        {
            using var bytes = new MemoryStream();
            using (var zip = new ZipArchive(bytes, ZipArchiveMode.Create, true))
            {
                using (var pool = zip.CreateEntry("pool.json").Open())
                    JsonSerializer.Serialize(pool, new { layerImages = new[] { new { id = "sample" } } });
                using (var meta = zip.CreateEntry("meta.json").Open())
                    JsonSerializer.Serialize(meta, new { kind = "folia-tempera-pool", schemaVersion = 1, imageCount = 1 });
                if (includeImage)
                {
                    using var image = zip.CreateEntry("images/sample.svg").Open();
                    image.Write("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>"u8);
                }
            }
            return bytes.ToArray();
        }
        var original = Archive(true);
        Transfer(archivePath, original, false, "zip");
        ExpectFailure(() => Transfer(archivePath, valid, true, "zip"));
        ExpectFailure(() => Transfer(archivePath, Archive(false), true, "zip"));
        ExpectFailure(() => Transfer(archivePath, original[..^12], true, "zip"));
        check(File.ReadAllBytes(archivePath).SequenceEqual(original), "a failed ZIP replacement retains the old file");
    }
}
