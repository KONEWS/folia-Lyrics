using System.Text;
using System.Text.Json;

// native/AtomicJsonFile.cs — replace JSON atomically and report IO failures without changing the caller's in-memory state.
namespace FoliaLyrics;
internal static class AtomicJsonFile
{
    // Write beside the target, flush to disk, then replace it; a failed replacement preserves the previous file.
    public static bool TrySave<T>(string root, string name, T value, JsonSerializerOptions json, Action<Exception> log)
    {
        try
        {
            var bytes = new UTF8Encoding(false).GetBytes(JsonSerializer.Serialize(value, json));
            Directory.CreateDirectory(root);
            Write(Path.Combine(root, name), bytes, overwrite: true);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log(e); return false; }
    }

    // 已序列化的 FIA 文档也用同目录的临时文件，保留原有缩进和非 ASCII 字符。
    internal static void Write(string path, ReadOnlySpan<byte> bytes, bool overwrite)
    {
        var temp = Path.Combine(Path.GetDirectoryName(path)!, $"{Guid.NewGuid():N}.tmp");
        var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        try
        {
            using (stream) { stream.Write(bytes); stream.Flush(true); }
            File.Move(temp, path, overwrite);
        }
        catch
        {
            try { File.Delete(temp); } catch { }
            throw;
        }
    }
}
