using System.Text;
using System.Text.Json;

// 独立 FIA 编辑只读写用户选定的文件，导入绑定另由歌词库处理。
namespace FoliaLyrics;
internal static class FiaFiles
{
    // 网页只能给文件名建议，不能指定目录、盘符或备用数据流。
    internal static string SuggestedName(string name)
    {
        name = name.Trim();
        if (name.EndsWith(".fia", StringComparison.OrdinalIgnoreCase)) name = name[..^4];
        if (name.Length is 0 or > 180) return "lyrics.edited.fia";
        var stem = string.Join('_', name.Split(Path.GetInvalidFileNameChars())).Trim(' ', '.');
        return stem.Length == 0 ? "lyrics.edited.fia" : stem + ".fia";
    }

    internal static string Read(string path)
    {
        RequireFiaPath(path);
        var content = LyricFiles.ReadText(path);
        Validate(content);
        return content;
    }

    internal static void Save(string path, string content, bool overwrite)
    {
        RequireFiaPath(path);
        Validate(content);
        AtomicJsonFile.Write(path, Encoding.UTF8.GetBytes(content), overwrite);
    }

    private static void RequireFiaPath(string path)
    {
        if (!Path.GetExtension(path).Equals(".fia", StringComparison.OrdinalIgnoreCase)
            || Path.GetFileName(path).IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            throw new InvalidDataException("请选择 .fia 文件。");
    }

    // 与 parseFoliaLyricDocument 一致，只校验必需字段，扩展元数据原样保存。
    private static void Validate(string content)
    {
        if (Encoding.UTF8.GetByteCount(content) > LyricFiles.MaximumTextBytes) throw new IOException("歌词文件超过 8 MB");
        using var document = JsonDocument.Parse(content);
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object
            || !root.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || !format.ValueEquals("folia-lyricdata")
            || !root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number || version.GetDouble() != 1
            || !root.TryGetProperty("lyrics", out var lyrics) || lyrics.ValueKind != JsonValueKind.Object
            || !lyrics.TryGetProperty("lines", out var lines) || lines.ValueKind != JsonValueKind.Array || lines.GetArrayLength() == 0)
            throw new InvalidDataException("无法识别 FIA 歌词。");

        static bool Timed(JsonElement item, string textField) => item.ValueKind == JsonValueKind.Object
            && item.TryGetProperty(textField, out var text) && text.ValueKind == JsonValueKind.String
            && item.TryGetProperty("startTime", out var start) && start.ValueKind == JsonValueKind.Number && double.IsFinite(start.GetDouble())
            && item.TryGetProperty("endTime", out var end) && end.ValueKind == JsonValueKind.Number && double.IsFinite(end.GetDouble());
        foreach (var line in lines.EnumerateArray())
        {
            if (!Timed(line, "fullText") || !line.TryGetProperty("words", out var words) || words.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException("FIA 歌词行格式有误。");
            foreach (var word in words.EnumerateArray())
                if (!Timed(word, "text")) throw new InvalidDataException("FIA 逐词时间轴格式有误。");
        }
    }
}
