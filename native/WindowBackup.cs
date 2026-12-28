using System.Text.Json;

// Only the native picker can grant a destination. A renderer never sends or receives its path.
namespace FoliaLyrics;
internal sealed partial class MainWindow
{
    private BackupFile? backup;
    private bool choosingBackup;
    private System.Windows.Forms.Timer? backupTimeout;

    private string? ChooseBackupPath(string kind)
    {
        using var dialog = new SaveFileDialog
        {
            Filter = kind == "json" ? "JSON|*.json" : "ZIP|*.zip",
            DefaultExt = kind, AddExtension = true, OverwritePrompt = true, RestoreDirectory = true,
            FileName = kind == "json" ? "folia-Lyrics-visual-settings.json" : $"folia-Lyrics-tempera-{DateTime.Now:yyyyMMdd}.zip",
        };
        return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
    }

    private void CancelBackup()
    {
        backupTimeout?.Dispose();
        backupTimeout = null;
        try { backup?.Dispose(); } catch (Exception error) { DataFiles.Log(error); }
        backup = null;
    }

    // Acknowledge one bounded chunk at a time so ZIP size does not affect the web message limit.
    private void HandleBackup(JsonElement value)
    {
        var requestId = value.Text("requestId");
        if (requestId.Length is 0 or > 80) return;
        void Reply(string status, long offset = 0) => Send("backupFile", new { requestId, status, offset });
        if (choosingBackup || (backup is not null && backup.Id != requestId)) { Reply("failed"); return; }
        try
        {
            backupTimeout?.Stop();
            switch (value.Text("action"))
            {
                case "start" when backup is null:
                    var kind = value.Text("kind");
                    var length = value.GetProperty("length").GetInt32();
                    if (!BackupFile.ValidSize(kind, length)) throw new InvalidDataException("Unsupported backup.");
                    choosingBackup = true;
                    string? path;
                    try { path = ChooseBackupPath(kind); }
                    finally { choosingBackup = false; }
                    if (path is null || IsDisposed || Disposing) { Reply("cancelled"); return; }
                    backup = new BackupFile(requestId, path, kind, length, File.Exists(path));
                    backupTimeout = new System.Windows.Forms.Timer { Interval = 120_000 };
                    backupTimeout.Tick += (_, _) => CancelBackup();
                    break;
                case "chunk" when backup is not null:
                    backup.Append(value.GetProperty("offset").GetInt32(), value.Text("data"));
                    break;
                case "finish" when backup is not null:
                    backup.Commit();
                    CancelBackup();
                    Reply("saved");
                    return;
                case "abort":
                    CancelBackup();
                    Reply("cancelled");
                    return;
                default: throw new InvalidDataException("Unexpected backup message.");
            }
            backupTimeout!.Start();
            Reply("ready", backup.Position);
        }
        catch (Exception error)
        {
            CancelBackup();
            DataFiles.Log(error);
            Reply("failed");
        }
    }
}
