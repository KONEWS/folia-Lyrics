using System.IO.Compression;
using System.Text.Json;

// Write only to a user-selected backup, keeping the previous file until the complete transfer is valid.
namespace FoliaLyrics;
internal sealed class BackupFile : IDisposable
{
    internal const int ChunkBytes = 384 * 1024;
    private readonly string path, temp, kind;
    private readonly int length;
    private readonly bool overwrite;
    private readonly FileStream stream;
    private bool committed;
    internal string Id { get; }
    internal long Position => stream.Position;

    internal static bool ValidSize(string kind, int length) =>
        length > 0 && kind switch { "json" => length <= 8 * 1024 * 1024, "zip" => length <= 520 * 1024 * 1024, _ => false };

    internal BackupFile(string id, string path, string kind, int length, bool overwrite)
    {
        if (!ValidSize(kind, length) || !Path.GetExtension(path).Equals("." + kind, StringComparison.OrdinalIgnoreCase)
            || Path.GetFileName(path).IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            throw new InvalidDataException("Invalid backup type or size.");
        Id = id;
        this.path = path;
        this.overwrite = overwrite;
        this.kind = kind;
        this.length = length;
        temp = Path.Combine(Path.GetDirectoryName(path)!, $"{Guid.NewGuid():N}.tmp");
        stream = new FileStream(temp, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
    }

    internal void Append(int offset, string data)
    {
        if (offset != Position || data.Length is 0 or > ChunkBytes / 3 * 4)
            throw new InvalidDataException("Out-of-order backup chunk.");
        var bytes = Convert.FromBase64String(data);
        if (bytes.Length == 0 || Position + bytes.Length > length)
            throw new InvalidDataException("Invalid backup chunk length.");
        stream.Write(bytes);
    }

    // Never replace the destination on a truncated message, a format mismatch or a failed flush.
    internal void Commit()
    {
        if (Position != length) throw new InvalidDataException("Incomplete backup.");
        stream.Flush(true);
        stream.Position = 0;
        if (kind == "json")
        {
            using var document = JsonDocument.Parse(stream);
            if (document.RootElement.ValueKind != JsonValueKind.Object
                || !document.RootElement.TryGetProperty("visualizerTunings", out var settings)
                || settings.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid visual settings.");
        }
        else
        {
            using var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
            if (archive.GetEntry("meta.json") is null || archive.GetEntry("pool.json") is null
                || !archive.Entries.Any(e => e.FullName.StartsWith("images/", StringComparison.Ordinal) && e.Length > 0))
                throw new InvalidDataException("Invalid image backup.");
        }
        stream.Dispose();
        File.Move(temp, path, overwrite);
        committed = true;
    }

    public void Dispose()
    {
        try { stream.Dispose(); }
        finally { if (!committed) File.Delete(temp); }
    }
}
