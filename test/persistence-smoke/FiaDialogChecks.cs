using System.Text.Json;

// 在临时目录重放选择文件、取消和切歌，只替代原生对话框及导入入口。
namespace FoliaLyrics;
internal sealed partial class MainWindow
{
    private Song? song;
    private int lyricRevision;
    private string? importedPath;
    private Func<string?> pick = () => null;
    private Task<bool> ImportLyrics(string path) { importedPath = path; return Task.FromResult(true); }

    private enum DialogResult { OK, Cancel }
    private class OpenFileDialog : IDisposable
    {
        public string Title = "", Filter = "", FileName = "";
        public bool CheckFileExists;
        public DialogResult ShowDialog(MainWindow host)
        {
            FileName = host.pick() ?? "";
            return FileName.Length == 0 ? DialogResult.Cancel : DialogResult.OK;
        }
        public void Dispose() { }
    }
    private sealed class SaveFileDialog : OpenFileDialog
    {
        public string DefaultExt = "";
        public bool AddExtension, OverwritePrompt;
    }

    internal static async Task CheckFiaDialogs(Action<bool, string> check, string path, string content)
    {
        var host = new MainWindow { pick = () => path };
        async Task<JsonElement> Request(string type, string expected, string key = "", string sessionId = "", bool apply = false)
        {
            var value = new { requestId = "fixture", songKey = key, sessionId, name = "draft.fia", content, apply };
            host.Messages.Clear();
            await host.HandleFiaCommand(JsonSerializer.SerializeToElement(new { type, value }));
            var reply = host.Messages.Single();
            check(reply.Type == "fiaFile" && reply.Data.GetProperty("requestId").GetString() == "fixture"
                && reply.Data.GetProperty("status").GetString() == expected, $"FIA {type} replies once with {expected}");
            return reply.Data;
        }
        var opened = await Request("openFia", "opened");
        check(opened.GetProperty("name").GetString() == Path.GetFileName(path) && opened.GetProperty("content").GetString() == File.ReadAllText(path),
            "standalone file returns its leaf name and lyrics only");
        host.pick = () => null;
        await Request("saveFia", "cancelled", apply: true);
        check(File.ReadAllText(path) != content, "cancelled FIA does not write");
        host.pick = () => path;
        await Request("saveFia", "saved");
        check(host.importedPath is null && File.ReadAllText(path) == content, "standalone save writes without binding");

        var current = new Song("song", "title", "", "", "", false, 0, 0, 1, false, [], SessionId: "first");
        host.song = current;
        await Request("saveFia", "changed", "old", "first", true);
        host.pick = () => { host.song = current with { SessionId = "second" }; return path; };
        await Request("saveFia", "changed", "song", "first", true);
        host.pick = () => { host.lyricRevision++; return path; };
        await Request("saveFia", "changed", "song", "second", true);
        check(host.importedPath is null, "stale song, player replacement and newer lyric selection prevent binding");
        host.pick = () => path;
        await Request("saveFia", "applied", "song", "second", true);
        check(host.importedPath == path, "an unchanged target accepts the selected FIA");
        host.song = null;
        await Request("saveFia", "applied", apply: true);
    }
}
