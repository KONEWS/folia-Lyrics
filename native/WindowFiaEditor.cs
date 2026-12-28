using System.Text.Json;

// 独立打开和另存均经原生对话框，只有明确选择应用时才变更当前歌曲绑定。
namespace FoliaLyrics;
internal sealed partial class MainWindow
{
    private const string FiaFilter = "Folia 歌词|*.fia";
    private bool fiaDialogBusy;

    // WebView 可能在对话框嵌套的消息循环中再次发出请求，逐一答复且只允许一个文件操作。
    private async Task HandleFiaCommand(JsonElement command)
    {
        var value = command.GetProperty("value");
        var requestId = value.GetProperty("requestId").GetString();
        if (requestId is null || requestId.Length is 0 or > 80) return;
        void Reply(string status) => Send("fiaFile", new { requestId, status });
        if (fiaDialogBusy) { Reply("failed"); return; }
        fiaDialogBusy = true;
        try
        {
            if (command.GetProperty("type").ValueEquals("openFia"))
            {
                using var dialog = new OpenFileDialog { Title = "编辑独立 FIA 文件", Filter = FiaFilter, CheckFileExists = true };
                if (dialog.ShowDialog(this) != DialogResult.OK) { Reply("cancelled"); return; }
                var path = dialog.FileName;
                var content = await Task.Run(() => FiaFiles.Read(path));
                Send("fiaFile", new { requestId, status = "opened", name = Path.GetFileName(path), content });
            }
            else Reply(await SaveFia(value));
        }
        catch (Exception error) { DataFiles.Log(error); Reply("failed"); }
        finally { fiaDialogBusy = false; }
    }

    // 即使用户在对话框打开期间切歌，也能保存草稿，应用前必须再次核对曲目和会话。
    private async Task<string> SaveFia(JsonElement value)
    {
        var apply = value.GetProperty("apply").GetBoolean();
        var songKey = apply ? value.GetProperty("songKey").GetString() : null;
        var sessionId = apply ? value.GetProperty("sessionId").GetString() : null;
        var revision = lyricRevision;
        bool CurrentTarget() => !IsDisposed && !Disposing && revision == lyricRevision
            && (song?.Key ?? "") == songKey && (song?.SessionId ?? "") == sessionId;
        var canApply = apply && CurrentTarget();
        using var dialog = new SaveFileDialog
        {
            Title = apply ? "另存为 FIA 并应用到当前歌曲" : "另存为 FIA",
            Filter = FiaFilter, DefaultExt = "fia", AddExtension = true, OverwritePrompt = true,
            FileName = FiaFiles.SuggestedName(value.GetProperty("name").GetString() ?? ""),
        };
        if (dialog.ShowDialog(this) != DialogResult.OK) return "cancelled";
        var path = dialog.FileName;
        var overwrite = File.Exists(path);
        await Task.Run(() => FiaFiles.Save(path, value.GetProperty("content").GetString() ?? "", overwrite));
        if (!apply) return "saved";
        if (!canApply || !CurrentTarget()) return "changed";
        return await ImportLyrics(path) ? "applied" : "changed";
    }
}
