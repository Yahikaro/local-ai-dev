using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media.Imaging;
using LocalAIDev.Core;
using Microsoft.Win32;

namespace LocalAIDev.Views
{
    public sealed class CodeView : UserControl
    {
        private readonly MainWindow _win;
        private readonly Border _bodyHost = new Border();
        private string _subRoute = "projects";
        private int? _projectId;
        private int? _taskId;
        private string _projTab = "tasks";
        private string _curDirRel = "";
        private TextBox? _liveDeltaBox;

        private static readonly Dictionary<string, (string Ru, string Brush)> StatusMap = new()
        {
            ["draft"] = ("Черновик", "MutedBrush"),
            ["queued"] = ("В очереди", "MutedBrush"),
            ["running"] = ("Выполняется", "AccentBrush"),
            ["waiting"] = ("Ждёт вас", "WarnBrush"),
            ["paused"] = ("Пауза", "MutedBrush"),
            ["done"] = ("Готово", "OkBrush"),
            ["failed"] = ("Ошибка", "BadBrush"),
            ["cancelled"] = ("Отменена", "MutedBrush"),
        };

        public CodeView(MainWindow win)
        {
            _win = win;
            Content = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                Padding = new Thickness(26, 20, 26, 28),
                Content = _bodyHost,
            };
        }

        public async Task NavigateSubAsync(string route, int? id = null)
        {
            _subRoute = route;
            if (route == "project" && id.HasValue) _projectId = id;
            if (route == "task" && id.HasValue) _taskId = id;
            _liveDeltaBox = null;

            try
            {
                if (route == "projects") await RenderProjectsListAsync();
                else if (route == "project" && _projectId.HasValue) await RenderProjectWorkspaceAsync(_projectId.Value);
                else if (route == "task" && _taskId.HasValue) await RenderTaskDetailAsync(_taskId.Value);
                else if (route == "queue") await RenderQueueOverviewAsync();
                else if (route == "memory") await RenderGlobalMemoryAsync();
                else await RenderProjectsListAsync();
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
        }

        public async Task OnTaskSseAsync(JsonObject ev)
        {
            int tid = ev["task_id"]?.GetValue<int>() ?? 0;
            if (_subRoute != "task" || _taskId != tid) return;
            string type = ev["type"]?.GetValue<string>() ?? "";
            if (type == "delta" && _liveDeltaBox != null)
            {
                _liveDeltaBox.Text = ev["text"]?.GetValue<string>() ?? "";
                return;
            }
            if (type == "task_event")
                await RenderTaskDetailAsync(tid);
        }

        public async Task OnBackendChangedAsync(string what)
        {
            if (_subRoute == "queue" && (what == "tasks" || what == "settings")) await RenderQueueOverviewAsync();
            else if (_subRoute == "project" && _projectId.HasValue && (what == "tasks" || what == "screenshots")) await RenderProjectWorkspaceAsync(_projectId.Value);
            else if (_subRoute == "projects" && what == "projects") await RenderProjectsListAsync();
        }

        private static Border StatusBadge(string status)
        {
            var info = StatusMap.TryGetValue(status, out var v) ? v : (status, "MutedBrush");
            return UiKit.Badge(info.Item1, info.Item2);
        }

        private static string FmtTime(long? ms) =>
            ms.HasValue && ms.Value > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(ms.Value).LocalDateTime.ToString("dd.MM.yyyy HH:mm") : "—";

        // ---------------- 1. СПИСОК ПРОЕКТОВ ----------------
        private async Task RenderProjectsListAsync()
        {
            var projs = await _win.Api.GetAsync("/api/projects") as JsonArray ?? new JsonArray();
            var sp = new StackPanel { MaxWidth = 1040 };
            sp.Children.Add(UiKit.Title("Проекты"));
            sp.Children.Add(UiKit.Muted("Файлы остаются на вашем диске. Перед каждым заданием агент создаёт git-контрольную точку."));

            var formsGrid = new Grid { Margin = new Thickness(0, 14, 0, 10) };
            formsGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            formsGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
            formsGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            // Новый проект
            var newSp = new StackPanel();
            newSp.Children.Add(UiKit.SectionTitle("Новый проект"));
            newSp.Children.Add(UiKit.Label("Название"));
            var nameInp = UiKit.InputBox();
            newSp.Children.Add(nameInp);
            newSp.Children.Add(UiKit.Label("Описание (необязательно)"));
            var descInp = UiKit.InputBox();
            newSp.Children.Add(descInp);
            string defDir = _win.State?["settings"]?["projects_dir"]?.GetValue<string>() ?? "";
            var hintNew = UiKit.Muted($"Папка будет создана в {defDir}, внутри включится git.", 12);
            hintNew.Margin = new Thickness(0, 8, 0, 10);
            newSp.Children.Add(hintNew);
            var createBtn = UiKit.ActionButton("Создать проект", "primary");
            createBtn.HorizontalAlignment = HorizontalAlignment.Left;
            createBtn.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(nameInp.Text)) return;
                try
                {
                    var r = await _win.Api.PostAsync("/api/projects", new { name = nameInp.Text.Trim(), description = descInp.Text.Trim() });
                    int id = r?["id"]?.GetValue<int>() ?? 0;
                    await _win.RefreshGlobalAsync();
                    if (id > 0) _win.Navigate("project", id);
                }
                catch (Exception ex) { _win.ShowToast(ex.Message, true); }
            };
            newSp.Children.Add(createBtn);
            var cardNew = UiKit.Card(newSp);
            Grid.SetColumn(cardNew, 0);
            formsGrid.Children.Add(cardNew);

            // Импорт существующей папки
            var impSp = new StackPanel();
            impSp.Children.Add(UiKit.SectionTitle("Импорт существующей папки"));
            impSp.Children.Add(UiKit.Label("Путь к папке на диске"));
            var pathDock = new DockPanel();
            var browseBtn = UiKit.SmallButton("Обзор…");
            browseBtn.Margin = new Thickness(6, 0, 0, 0);
            DockPanel.SetDock(browseBtn, Dock.Right);
            var pathInp = UiKit.InputBox();
            browseBtn.Click += (_, _) =>
            {
                var dlg = new OpenFolderDialog { Title = "Выберите папку проекта" };
                if (dlg.ShowDialog(_win) == true) pathInp.Text = dlg.FolderName;
            };
            pathDock.Children.Add(browseBtn);
            pathDock.Children.Add(pathInp);
            impSp.Children.Add(pathDock);
            impSp.Children.Add(UiKit.Label("Название (по умолчанию имя папки)"));
            var impNameInp = UiKit.InputBox();
            impSp.Children.Add(impNameInp);
            var hintImp = UiKit.Muted("Файлы не изменяются: приложение определит стек и запишет обзор в память проекта.", 12);
            hintImp.Margin = new Thickness(0, 8, 0, 10);
            impSp.Children.Add(hintImp);
            var impBtn = UiKit.ActionButton("Импортировать", "primary");
            impBtn.HorizontalAlignment = HorizontalAlignment.Left;
            impBtn.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(pathInp.Text)) return;
                try
                {
                    var r = await _win.Api.PostAsync("/api/projects", new { import = true, path = pathInp.Text.Trim(), name = impNameInp.Text.Trim() });
                    int id = r?["id"]?.GetValue<int>() ?? 0;
                    await _win.RefreshGlobalAsync();
                    if (id > 0) _win.Navigate("project", id);
                }
                catch (Exception ex) { _win.ShowToast(ex.Message, true); }
            };
            impSp.Children.Add(impBtn);
            var cardImp = UiKit.Card(impSp);
            Grid.SetColumn(cardImp, 2);
            formsGrid.Children.Add(cardImp);
            sp.Children.Add(formsGrid);

            sp.Children.Add(UiKit.SectionTitle("Ваши проекты"));
            if (projs.Count == 0)
                sp.Children.Add(UiKit.Card(UiKit.Muted("Проектов пока нет. Создайте новый или импортируйте папку выше.")));
            else
            {
                foreach (var p in projs.OfType<JsonObject>())
                {
                    int pid = p["id"]?.GetValue<int>() ?? 0;
                    string pname = p["name"]?.GetValue<string>() ?? "";
                    string ppath = p["path"]?.GetValue<string>() ?? "";
                    string stack = p["stack"]?.GetValue<string>() ?? "стек не определён";
                    int done = p["done"]?.GetValue<int>() ?? 0;
                    int total = p["tasks"]?.GetValue<int>() ?? 0;

                    var row = new DockPanel();
                    var actPanel = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                    DockPanel.SetDock(actPanel, Dock.Right);

                    var badge = UiKit.Badge($"Задач: {done}/{total}", done == total && total > 0 ? "OkBrush" : "MutedBrush");
                    badge.Margin = new Thickness(0, 0, 8, 0);
                    actPanel.Children.Add(badge);

                    var openBtn = UiKit.SmallButton("Открыть", "primary");
                    openBtn.Margin = new Thickness(0, 0, 6, 0);
                    openBtn.Click += (_, _) => _win.Navigate("project", pid);
                    actPanel.Children.Add(openBtn);

                    var delProjBtn = UiKit.SmallButton("Удалить", "danger");
                    delProjBtn.Click += async (_, _) =>
                    {
                        if (MessageBox.Show(_win, $"Убрать проект «{pname}» из списка? Файлы на диске не затрагиваются.", "Local AI Dev", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                        await _win.Api.DeleteAsync("/api/projects/" + pid);
                        await _win.RefreshGlobalAsync();
                        await RenderProjectsListAsync();
                    };
                    actPanel.Children.Add(delProjBtn);
                    row.Children.Add(actPanel);

                    var info = new StackPanel();
                    info.Children.Add(new TextBlock { Text = pname, FontWeight = FontWeights.SemiBold, FontSize = 14.5 });
                    info.Children.Add(UiKit.Muted($"{stack}  ·  {ppath}", 12));
                    row.Children.Add(info);

                    var card = UiKit.Card(row, new Thickness(14, 10, 14, 10), new Thickness(0, 0, 0, 8));
                    card.Cursor = Cursors.Hand;
                    card.MouseLeftButtonUp += (_, e) => { if (e.OriginalSource is not Button) _win.Navigate("project", pid); };
                    sp.Children.Add(card);
                }
            }

            _bodyHost.Child = sp;
        }

        // ---------------- 2. ЭКРАН ПРОЕКТА ----------------
        private async Task RenderProjectWorkspaceAsync(int pid)
        {
            var proj = await _win.Api.GetAsync("/api/projects/" + pid) as JsonObject;
            if (proj == null) return;

            var sp = new StackPanel { MaxWidth = 1080 };
            var head = new DockPanel { Margin = new Thickness(0, 0, 0, 10) };
            var delBtn = UiKit.SmallButton("Убрать из списка", "danger");
            delBtn.VerticalAlignment = VerticalAlignment.Top;
            delBtn.Click += async (_, _) =>
            {
                if (MessageBox.Show(_win, "Убрать проект из списка? Файлы на диске не затрагиваются.", "Local AI Dev", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                await _win.Api.DeleteAsync("/api/projects/" + pid);
                await _win.RefreshGlobalAsync();
                _win.Navigate("projects");
            };
            DockPanel.SetDock(delBtn, Dock.Right);
            head.Children.Add(delBtn);

            var titleStack = new StackPanel();
            titleStack.Children.Add(UiKit.Title(proj["name"]?.GetValue<string>() ?? "Проект"));
            string stackStr = proj["stack"]?.GetValue<string>() ?? "";
            titleStack.Children.Add(UiKit.Muted((proj["path"]?.GetValue<string>() ?? "") + (string.IsNullOrEmpty(stackStr) ? "" : "  ·  " + stackStr)));
            head.Children.Add(titleStack);
            sp.Children.Add(head);

            // Контекстные вкладки самого проекта
            var tabs = new (string Key, string Label)[]
            {
                ("tasks", "Задания"),
                ("spec", "ТЗ и план"),
                ("files", "Файлы"),
                ("git", "Git"),
                ("shots", "Скриншоты и зрение"),
                ("kb", "Базы знаний"),
                ("memory", "Память"),
                ("info", "Разбор стека"),
            };
            var tabRow = new WrapPanel { Margin = new Thickness(0, 2, 0, 14) };
            foreach (var (k, lbl) in tabs)
            {
                var b = UiKit.SmallButton(lbl, _projTab == k ? "primary" : "default");
                b.Margin = new Thickness(0, 0, 6, 6);
                string keyCopy = k;
                b.Click += async (_, _) => { _projTab = keyCopy; await RenderProjectWorkspaceAsync(pid); };
                tabRow.Children.Add(b);
            }
            sp.Children.Add(tabRow);

            var tabHost = new StackPanel();
            await PopulateProjectTabAsync(pid, proj, tabHost);
            sp.Children.Add(tabHost);

            _bodyHost.Child = sp;
        }

        private async Task PopulateProjectTabAsync(int pid, JsonObject proj, StackPanel host)
        {
            if (_projTab == "tasks")
            {
                // Форма создания нового задания с референсами и Ctrl+V скриншота
                var newCard = new StackPanel();
                newCard.Children.Add(UiKit.SectionTitle("Поставить задачу модели"));
                var promptBox = UiKit.InputBox("", multiline: true, minHeight: 82);
                newCard.Children.Add(promptBox);
                newCard.Children.Add(UiKit.Label("Критерий готовности (необязательно)"));
                var critBox = UiKit.InputBox();
                newCard.Children.Add(critBox);

                var refNames = new List<string>();
                var refChips = new WrapPanel { Margin = new Thickness(0, 6, 0, 4) };
                newCard.Children.Add(refChips);

                async Task AddRefBytesAsync(string fname, byte[] bytes)
                {
                    try
                    {
                        var r = await _win.Api.PostAsync($"/api/projects/{pid}/references", new { name = fname, data = Convert.ToBase64String(bytes) });
                        string saved = r?["name"]?.GetValue<string>() ?? fname;
                        refNames.Add(saved);
                        refChips.Children.Add(UiKit.Badge("references/" + saved, "AccentBrush"));
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                }

                DataObject.AddPastingHandler(promptBox, async (_, e) =>
                {
                    if (Clipboard.ContainsImage())
                    {
                        e.CancelCommand();
                        var img = Clipboard.GetImage();
                        if (img == null) return;
                        var enc = new PngBitmapEncoder();
                        enc.Frames.Add(BitmapFrame.Create(img));
                        using var ms = new MemoryStream();
                        enc.Save(ms);
                        await AddRefBytesAsync("reference.png", ms.ToArray());
                    }
                });

                var btnRow = new WrapPanel { Margin = new Thickness(0, 8, 0, 0) };
                var attBtn = UiKit.ActionButton("Прикрепить фото/референс", "default", Icons.Clip);
                attBtn.Margin = new Thickness(0, 0, 8, 0);
                attBtn.Click += async (_, _) =>
                {
                    var dlg = new OpenFileDialog { Multiselect = true, Title = "Выберите референсы (сохранятся в references/)" };
                    if (dlg.ShowDialog(_win) == true)
                    {
                        foreach (var f in dlg.FileNames)
                            await AddRefBytesAsync(Path.GetFileName(f), await File.ReadAllBytesAsync(f));
                    }
                };
                var sendTaskBtn = UiKit.ActionButton("Отправить в очередь", "primary");
                sendTaskBtn.Click += async (_, _) =>
                {
                    string txt = promptBox.Text.Trim();
                    if (string.IsNullOrEmpty(txt)) return;
                    try
                    {
                        string title = txt.Split('\n')[0];
                        if (title.Length > 80) title = title.Substring(0, 80);
                        var r = await _win.Api.PostAsync("/api/tasks", new { project_id = pid, title, prompt = txt, criteria = critBox.Text.Trim(), files = refNames.ToArray() });
                        int tid = r?["id"]?.GetValue<int>() ?? 0;
                        _win.ShowToast("Задача поставлена в очередь");
                        if (tid > 0) _win.Navigate("task", tid);
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                };
                btnRow.Children.Add(attBtn);
                btnRow.Children.Add(sendTaskBtn);
                newCard.Children.Add(btnRow);
                host.Children.Add(UiKit.Card(newCard));

                var tasks = await _win.Api.GetAsync("/api/tasks?project=" + pid) as JsonArray ?? new JsonArray();
                host.Children.Add(BuildTaskListSection(tasks, showProjectName: false, onReload: () => RenderProjectWorkspaceAsync(pid)));
            }
            else if (_projTab == "spec")
            {
                var sp = new StackPanel();
                sp.Children.Add(UiKit.SectionTitle("Техническое задание проекта"));
                var specBox = UiKit.InputBox(proj["spec"]?.GetValue<string>() ?? "", multiline: true, minHeight: 190);
                sp.Children.Add(specBox);
                var row = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
                var saveBtn = UiKit.ActionButton("Сохранить ТЗ");
                saveBtn.Margin = new Thickness(0, 0, 8, 0);
                saveBtn.Click += async (_, _) =>
                {
                    await _win.Api.PutAsync("/api/projects/" + pid, new { spec = specBox.Text });
                    _win.ShowToast("ТЗ сохранено");
                };
                var planBtn = UiKit.ActionButton("Разбить ТЗ на задачи (через очередь)", "primary");
                planBtn.Click += async (_, _) =>
                {
                    try
                    {
                        await _win.Api.PostAsync($"/api/projects/{pid}/plan", new { spec = specBox.Text });
                        _win.ShowToast("Разбор ТЗ поставлен в очередь. Черновики появятся ниже.");
                        await RenderProjectWorkspaceAsync(pid);
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                };
                row.Children.Add(saveBtn);
                row.Children.Add(planBtn);
                sp.Children.Add(row);
                host.Children.Add(UiKit.Card(sp));

                var drafts = await _win.Api.GetAsync($"/api/tasks?project={pid}&status=draft") as JsonArray ?? new JsonArray();
                if (drafts.Count > 0)
                {
                    var qAll = UiKit.ActionButton($"Поставить все черновики в очередь ({drafts.Count})", "primary");
                    qAll.HorizontalAlignment = HorizontalAlignment.Left;
                    qAll.Margin = new Thickness(0, 0, 0, 10);
                    qAll.Click += async (_, _) =>
                    {
                        foreach (var d in drafts.OfType<JsonObject>())
                        {
                            int tid = d["id"]?.GetValue<int>() ?? 0;
                            if (tid > 0) await _win.Api.PostAsync($"/api/tasks/{tid}/queue");
                        }
                        await RenderProjectWorkspaceAsync(pid);
                    };
                    host.Children.Add(qAll);
                }
                host.Children.Add(BuildTaskListSection(drafts, false, () => RenderProjectWorkspaceAsync(pid)));
            }
            else if (_projTab == "files")
            {
                var grid = new Grid();
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(270) });
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
                grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

                var treeStack = new StackPanel();
                var edStack = new StackPanel();
                edStack.Children.Add(UiKit.Muted("Выберите текстовый файл слева для просмотра или редактирования."));

                async Task LoadDirAsync(string rel)
                {
                    _curDirRel = rel;
                    treeStack.Children.Clear();
                    treeStack.Children.Add(UiKit.Muted(string.IsNullOrEmpty(rel) ? "Корень проекта /" : "/" + rel, 12));
                    if (!string.IsNullOrEmpty(rel))
                    {
                        var upBtn = UiKit.SmallButton("← На уровень выше");
                        upBtn.HorizontalAlignment = HorizontalAlignment.Stretch;
                        upBtn.Margin = new Thickness(0, 6, 0, 4);
                        var parent = rel.Contains('/') ? rel.Substring(0, rel.LastIndexOf('/')) : "";
                        upBtn.Click += async (_, _) => await LoadDirAsync(parent);
                        treeStack.Children.Add(upBtn);
                    }
                    var items = await _win.Api.GetAsync($"/api/projects/{pid}/files?path={Uri.EscapeDataString(rel)}") as JsonArray ?? new JsonArray();
                    foreach (var it in items.OfType<JsonObject>())
                    {
                        string fn = it["name"]?.GetValue<string>() ?? "";
                        bool isDir = it["dir"]?.GetValue<bool>() ?? false;
                        string childRel = string.IsNullOrEmpty(rel) ? fn : $"{rel}/{fn}";
                        var b = UiKit.SmallButton(isDir ? $"📁 {fn}/" : fn);
                        b.HorizontalContentAlignment = HorizontalAlignment.Left;
                        b.Margin = new Thickness(0, 2, 0, 2);
                        b.Click += async (_, _) =>
                        {
                            if (isDir) await LoadDirAsync(childRel);
                            else await OpenFileAsync(childRel);
                        };
                        treeStack.Children.Add(b);
                    }
                }

                async Task OpenFileAsync(string relFile)
                {
                    try
                    {
                        var r = await _win.Api.GetAsync($"/api/projects/{pid}/file?path={Uri.EscapeDataString(relFile)}") as JsonObject;
                        edStack.Children.Clear();
                        var top = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
                        var saveBtn = UiKit.SmallButton("Сохранить файл", "primary");
                        DockPanel.SetDock(saveBtn, Dock.Right);
                        top.Children.Add(saveBtn);
                        top.Children.Add(new TextBlock { Text = relFile, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });

                        var codeBox = UiKit.InputBox(r?["text"]?.GetValue<string>() ?? "", multiline: true, mono: true, minHeight: 420);
                        saveBtn.Click += async (_, _) =>
                        {
                            await _win.Api.PutAsync($"/api/projects/{pid}/file", new { path = relFile, text = codeBox.Text });
                            _win.ShowToast("Файл сохранён");
                        };
                        edStack.Children.Add(top);
                        edStack.Children.Add(codeBox);
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                }

                await LoadDirAsync(_curDirRel);
                var cLeft = UiKit.Card(treeStack); Grid.SetColumn(cLeft, 0);
                var cRight = UiKit.Card(edStack); Grid.SetColumn(cRight, 2);
                grid.Children.Add(cLeft);
                grid.Children.Add(cRight);
                host.Children.Add(grid);
            }
            else if (_projTab == "git")
            {
                var g = await _win.Api.GetAsync($"/api/projects/{pid}/git") as JsonObject;
                if (g?["repo"]?.GetValue<bool>() != true)
                {
                    var sp = new StackPanel();
                    sp.Children.Add(UiKit.Muted("Папка проекта ещё не инициализирована в Git. Включите Git для контрольных точек и безопасного отката."));
                    var initBtn = UiKit.ActionButton("Включить Git", "primary");
                    initBtn.HorizontalAlignment = HorizontalAlignment.Left;
                    initBtn.Margin = new Thickness(0, 10, 0, 0);
                    initBtn.Click += async (_, _) => { await _win.Api.PostAsync($"/api/projects/{pid}/git/init"); await RenderProjectWorkspaceAsync(pid); };
                    sp.Children.Add(initBtn);
                    host.Children.Add(UiKit.Card(sp));
                    return;
                }
                var actRow = new WrapPanel { Margin = new Thickness(0, 0, 0, 12) };
                var cpBtn = UiKit.ActionButton("Создать контрольную точку", "primary");
                cpBtn.Margin = new Thickness(0, 0, 8, 0);
                cpBtn.Click += async (_, _) =>
                {
                    var r = await _win.Api.PostAsync($"/api/projects/{pid}/git/checkpoint");
                    _win.ShowToast(r?["ok"]?.GetValue<bool>() == true ? "Контрольная точка создана" : (r?["out"]?.GetValue<string>() ?? "Нет изменений"));
                    await RenderProjectWorkspaceAsync(pid);
                };
                var diffHost = new Border();
                var diffBtn = UiKit.ActionButton("Показать полный diff");
                diffBtn.Click += async (_, _) =>
                {
                    var d = await _win.Api.GetAsync($"/api/projects/{pid}/diff") as JsonObject;
                    diffHost.Child = UiKit.Card(UiKit.SelectableText(d?["diff"]?.GetValue<string>() ?? "Различий нет", mono: true));
                };
                actRow.Children.Add(cpBtn);
                actRow.Children.Add(diffBtn);
                host.Children.Add(actRow);

                string stText = g["status"]?.GetValue<string>() ?? "";
                host.Children.Add(UiKit.Card(UiKit.SelectableText(string.IsNullOrWhiteSpace(stText) ? "Рабочая папка чистая" : stText, mono: true)));
                host.Children.Add(diffHost);

                host.Children.Add(UiKit.SectionTitle("История коммитов и контрольных точек"));
                var logArr = g["log"] as JsonArray ?? new JsonArray();
                foreach (var entry in logArr.OfType<JsonArray>())
                {
                    if (entry.Count < 3) continue;
                    string hash = entry[0]?.GetValue<string>() ?? "";
                    string when = entry[1]?.GetValue<string>() ?? "";
                    string msg = entry[2]?.GetValue<string>() ?? "";

                    var dp = new DockPanel();
                    var rb = UiKit.SmallButton("Откатить сюда", "danger");
                    rb.Click += async (_, _) =>
                    {
                        if (MessageBox.Show(_win, $"Откатить проект к коммиту {hash}? Текущее состояние будет предварительно сохранено отдельным коммитом.", "Откат Git", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                        await _win.Api.PostAsync($"/api/projects/{pid}/git/rollback", new { hash, confirm = true });
                        _win.ShowToast("Откат выполнен");
                        await RenderProjectWorkspaceAsync(pid);
                    };
                    DockPanel.SetDock(rb, Dock.Right);
                    dp.Children.Add(rb);
                    dp.Children.Add(UiKit.SelectableText($"{hash}  ·  {msg}  ({when})", mono: true));
                    host.Children.Add(UiKit.Card(dp, new Thickness(12, 8, 12, 8), new Thickness(0, 0, 0, 6)));
                }
            }
            else if (_projTab == "shots")
            {
                var ctrl = new StackPanel();
                ctrl.Children.Add(UiKit.SectionTitle("Скриншоты проекта в браузере Edge (CDP)"));
                ctrl.Children.Add(UiKit.Muted("Агент может сам снимать эти скриншоты и анализировать их через эстафету зрения (инструмент inspect_visual), либо вы можете снять свежий скриншот вручную ниже."));

                var row = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
                var pageInp = UiKit.InputBox("index.html"); pageInp.Width = 170; pageInp.Margin = new Thickness(0, 0, 8, 0);
                var vpCombo = UiKit.Combo(); vpCombo.Width = 170; vpCombo.Margin = new Thickness(0, 0, 8, 0);
                vpCombo.Items.Add(new ComboBoxItem { Content = "Десктоп (1280×800)", Tag = "desktop", IsSelected = true });
                vpCombo.Items.Add(new ComboBoxItem { Content = "Мобильный (375×800)", Tag = "mobile" });
                var thCombo = UiKit.Combo(); thCombo.Width = 150; thCombo.Margin = new Thickness(0, 0, 8, 0);
                thCombo.Items.Add(new ComboBoxItem { Content = "Тёмная тема", Tag = "dark", IsSelected = true });
                thCombo.Items.Add(new ComboBoxItem { Content = "Светлая тема", Tag = "light" });

                var capBtn = UiKit.ActionButton("Сделать скриншот", "primary");
                capBtn.Click += async (_, _) =>
                {
                    capBtn.IsEnabled = false;
                    try
                    {
                        string vp = (vpCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "desktop";
                        string th = (thCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "dark";
                        await _win.Api.PostAsync($"/api/projects/{pid}/screenshot", new { page = pageInp.Text.Trim(), viewport = vp, theme = th });
                        _win.ShowToast("Скриншот обновлён");
                        await RenderProjectWorkspaceAsync(pid);
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                    finally { capBtn.IsEnabled = true; }
                };
                row.Children.Add(pageInp); row.Children.Add(vpCombo); row.Children.Add(thCombo); row.Children.Add(capBtn);
                ctrl.Children.Add(row);
                host.Children.Add(UiKit.Card(ctrl));

                var shots = await _win.Api.GetAsync($"/api/projects/{pid}/screenshots") as JsonArray ?? new JsonArray();
                if (shots.Count == 0)
                    host.Children.Add(UiKit.Card(UiKit.Muted("Скриншотов пока нет.")));
                else
                {
                    foreach (var s in shots.OfType<JsonObject>())
                    {
                        string sname = s["name"]?.GetValue<string>() ?? "";
                        string surl = s["url"]?.GetValue<string>() ?? "";
                        long sts = s["ts"]?.GetValue<long>() ?? 0;
                        var cardSp = new StackPanel();
                        cardSp.Children.Add(new TextBlock { Text = $"{sname}  ·  {FmtTime(sts)}", FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 8) });
                        try
                        {
                            var bytes = await _win.Api.GetBytesAsync(surl);
                            using var ms = new MemoryStream(bytes);
                            var bmp = new BitmapImage();
                            bmp.BeginInit();
                            bmp.CacheOption = BitmapCacheOption.OnLoad;
                            bmp.StreamSource = ms;
                            bmp.EndInit();
                            bmp.Freeze();
                            var img = new Image { Source = bmp, MaxHeight = 460, Stretch = System.Windows.Media.Stretch.Uniform, HorizontalAlignment = HorizontalAlignment.Left };
                            cardSp.Children.Add(img);
                        }
                        catch { cardSp.Children.Add(UiKit.Muted("Не удалось загрузить превью изображения.")); }
                        host.Children.Add(UiKit.Card(cardSp));
                    }
                }
            }
            else if (_projTab == "kb")
            {
                var kbs = await _win.Api.GetAsync("/api/kbs") as JsonArray ?? new JsonArray();
                var active = new HashSet<string>((proj["kb_ids"]?.GetValue<string>() ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries));
                var sp = new StackPanel();
                sp.Children.Add(UiKit.SectionTitle("Базы знаний, подключённые к проекту"));
                sp.Children.Add(UiKit.Muted("Перед каждым заданием агент ищет релевантные фрагменты в отмеченных базах и добавляет их в контекст."));
                if (kbs.Count == 0) sp.Children.Add(UiKit.Muted("Баз знаний пока нет — создайте их в разделе «Базы знаний»."));
                var cbs = new List<CheckBox>();
                foreach (var k in kbs.OfType<JsonObject>())
                {
                    string kid = (k["id"]?.GetValue<int>() ?? 0).ToString();
                    var cb = new CheckBox { Content = $"{k["name"]?.GetValue<string>()} ({k["docs"]?.GetValue<int>() ?? 0} док.)", Tag = kid, IsChecked = active.Contains(kid) };
                    cbs.Add(cb);
                    sp.Children.Add(cb);
                }
                if (cbs.Count > 0)
                {
                    var saveBtn = UiKit.ActionButton("Сохранить выбор", "primary");
                    saveBtn.HorizontalAlignment = HorizontalAlignment.Left;
                    saveBtn.Margin = new Thickness(0, 10, 0, 0);
                    saveBtn.Click += async (_, _) =>
                    {
                        var ids = string.Join(",", cbs.Where(c => c.IsChecked == true).Select(c => c.Tag?.ToString()));
                        await _win.Api.PutAsync("/api/projects/" + pid, new { kb_ids = ids });
                        _win.ShowToast("Подключённые базы сохранены");
                    };
                    sp.Children.Add(saveBtn);
                }
                host.Children.Add(UiKit.Card(sp));
            }
            else if (_projTab == "memory")
            {
                await BuildMemoryPanelAsync(host, pid);
            }
            else if (_projTab == "info")
            {
                JsonObject? an = null;
                try { an = JsonNode.Parse(proj["analysis"]?.GetValue<string>() ?? "{}") as JsonObject; } catch { }
                var sp = new StackPanel();
                sp.Children.Add(UiKit.SectionTitle("Автоматический разбор проекта"));
                string stack = string.Join(", ", (an?["stack"] as JsonArray ?? new JsonArray()).Select(x => x?.GetValue<string>()));
                string entries = string.Join(", ", (an?["entries"] as JsonArray ?? new JsonArray()).Select(x => x?.GetValue<string>()));
                int filesCnt = an?["files"]?.GetValue<int>() ?? 0;
                int testsCnt = an?["tests"]?.GetValue<int>() ?? 0;
                int todoCnt = an?["todo"]?.GetValue<int>() ?? 0;

                sp.Children.Add(UiKit.SelectableText(
                    $"Стек: {(string.IsNullOrEmpty(stack) ? "не определён" : stack)}\n" +
                    $"Файлов: {filesCnt}  ·  Тестовых файлов: {testsCnt}  ·  TODO/FIXME: {todoCnt}\n" +
                    $"Точки входа: {(string.IsNullOrEmpty(entries) ? "—" : entries)}"));

                var reBtn = UiKit.ActionButton("Проанализировать заново");
                reBtn.HorizontalAlignment = HorizontalAlignment.Left;
                reBtn.Margin = new Thickness(0, 10, 0, 0);
                reBtn.Click += async (_, _) => { await _win.Api.PostAsync($"/api/projects/{pid}/analyze"); await RenderProjectWorkspaceAsync(pid); };
                sp.Children.Add(reBtn);
                host.Children.Add(UiKit.Card(sp));
            }
        }

        // ---------------- 3. СТРАНИЦА ЗАДАЧИ ----------------
        private async Task RenderTaskDetailAsync(int tid)
        {
            var data = await _win.Api.GetAsync("/api/tasks/" + tid) as JsonObject;
            var t = data?["task"] as JsonObject;
            if (t == null) return;

            int pid = t["project_id"]?.GetValue<int>() ?? 0;
            string status = t["status"]?.GetValue<string>() ?? "queued";
            string cp = t["checkpoint"]?.GetValue<string>() ?? "";

            var sp = new StackPanel { MaxWidth = 1040 };
            var navRow = new WrapPanel { Margin = new Thickness(0, 0, 0, 8) };
            var backProj = UiKit.SmallButton("← К проекту");
            backProj.Margin = new Thickness(0, 0, 6, 0);
            backProj.Click += (_, _) => _win.Navigate("project", pid);
            var backQueue = UiKit.SmallButton("Очередь задач");
            backQueue.Click += (_, _) => _win.Navigate("queue");
            navRow.Children.Add(backProj);
            navRow.Children.Add(backQueue);
            sp.Children.Add(navRow);

            var titleDock = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            var stBadge = StatusBadge(status);
            DockPanel.SetDock(stBadge, Dock.Right);
            titleDock.Children.Add(stBadge);
            titleDock.Children.Add(UiKit.Title($"#{tid}  {t["title"]?.GetValue<string>()}"));
            sp.Children.Add(titleDock);

            var ctrlRow = new WrapPanel { Margin = new Thickness(0, 0, 0, 12) };
            void AddAct(string act, string label, string kind = "default")
            {
                var b = UiKit.SmallButton(label, kind);
                b.Margin = new Thickness(0, 0, 6, 0);
                b.Click += async (_, _) => { await _win.Api.PostAsync($"/api/tasks/{tid}/{act}"); await RenderTaskDetailAsync(tid); };
                ctrlRow.Children.Add(b);
            }
            if (status is "queued" or "running" or "waiting") { AddAct("pause", "Пауза"); AddAct("cancel", "Отменить", "danger"); }
            else if (status == "paused") { AddAct("resume", "Продолжить", "primary"); AddAct("cancel", "Отменить", "danger"); }
            else if (status == "draft") { AddAct("queue", "В очередь", "primary"); }
            else if (status is "failed" or "cancelled") { AddAct("retry", "Повторить", "primary"); }

            if (!string.IsNullOrEmpty(cp))
            {
                var rb = UiKit.SmallButton($"Откатить проект к точке {cp}", "danger");
                rb.Click += async (_, _) =>
                {
                    if (MessageBox.Show(_win, $"Вернуть файлы проекта к состоянию {cp} (до старта этой задачи)?", "Откат Git", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                    await _win.Api.PostAsync($"/api/projects/{pid}/git/rollback", new { hash = cp, confirm = true });
                    _win.ShowToast("Проект откачен к контрольной точке " + cp);
                };
                ctrlRow.Children.Add(rb);
            }
            sp.Children.Add(ctrlRow);

            sp.Children.Add(UiKit.Card(UiKit.SelectableText(
                $"Модель: {t["model"]?.GetValue<string>() ?? "—"}   ·   Попытки: {t["attempts"]?.GetValue<int>() ?? 0}/{t["max_attempts"]?.GetValue<int>() ?? 2}   ·   Git-точка: {(string.IsNullOrEmpty(cp) ? "нет" : cp)}\n" +
                $"Постановка:\n{t["prompt"]?.GetValue<string>() ?? ""}" +
                (string.IsNullOrEmpty(t["criteria"]?.GetValue<string>()) ? "" : $"\n\nКритерии: {t["criteria"]?.GetValue<string>()}"))));

            string err = t["error"]?.GetValue<string>() ?? "";
            if (!string.IsNullOrEmpty(err) && status != "done")
            {
                var errTb = UiKit.SelectableText("Ошибка: " + err, mono: true);
                errTb.SetResourceReference(TextBox.ForegroundProperty, "BadBrush");
                sp.Children.Add(UiKit.Card(errTb));
            }

            string resText = t["result"]?.GetValue<string>() ?? "";
            if (status == "done" && !string.IsNullOrEmpty(resText))
            {
                var resSp = new StackPanel();
                resSp.Children.Add(UiKit.SectionTitle("Итоговый отчёт"));
                resSp.Children.Add(MarkdownRenderer.Render(resText));
                sp.Children.Add(UiKit.Card(resSp));
            }

            sp.Children.Add(UiKit.SectionTitle("Ход выполнения"));
            var events = data?["events"] as JsonArray ?? new JsonArray();
            var toolSteps = new StackPanel();
            int stepCount = 0;

            void FlushSteps()
            {
                if (stepCount == 0) return;
                var exp = new Expander
                {
                    Header = $"Шаги инструментов и эстафеты моделей ({stepCount})",
                    Margin = new Thickness(0, 0, 0, 8),
                    Content = toolSteps,
                };
                exp.SetResourceReference(Control.ForegroundProperty, "MutedBrush");
                sp.Children.Add(UiKit.Card(exp, new Thickness(10, 6, 10, 6)));
                toolSteps = new StackPanel();
                stepCount = 0;
            }

            foreach (var ev in events.OfType<JsonObject>())
            {
                string et = ev["type"]?.GetValue<string>() ?? "info";
                string txt = ev["text"]?.GetValue<string>() ?? "";
                if (et == "text")
                {
                    FlushSteps();
                    sp.Children.Add(UiKit.Card(MarkdownRenderer.Render(txt)));
                }
                else
                {
                    stepCount++;
                    var line = UiKit.SelectableText($"[{et.ToUpperInvariant()}] {txt}", mono: true);
                    line.Margin = new Thickness(0, 3, 0, 3);
                    if (et == "error") line.SetResourceReference(TextBox.ForegroundProperty, "BadBrush");
                    else if (et == "tool") line.SetResourceReference(TextBox.ForegroundProperty, "AccentBrush");
                    else line.SetResourceReference(TextBox.ForegroundProperty, "MutedBrush");
                    toolSteps.Children.Add(line);
                }
            }
            FlushSteps();

            if (status is "running" or "waiting")
            {
                var liveSp = new StackPanel();
                liveSp.Children.Add(UiKit.Muted("Модель пишет ответ в реальном времени…"));
                _liveDeltaBox = UiKit.SelectableText("", mono: true);
                liveSp.Children.Add(_liveDeltaBox);
                sp.Children.Add(UiKit.Card(liveSp));
            }

            // Нижняя панель «Дописать модели»
            var followSp = new StackPanel();
            followSp.Children.Add(UiKit.SectionTitle("Дописать модели (уточнение или следующий шаг)"));
            var followBox = UiKit.InputBox("", multiline: true, minHeight: 64);
            followSp.Children.Add(followBox);
            var followBtn = UiKit.ActionButton("Отправить продолжением", "primary");
            followBtn.HorizontalAlignment = HorizontalAlignment.Left;
            followBtn.Margin = new Thickness(0, 8, 0, 0);
            followBtn.Click += async (_, _) =>
            {
                string txt = followBox.Text.Trim();
                if (string.IsNullOrEmpty(txt)) return;
                string prev = resText.Length > 1200 ? resText.Substring(0, 1200) : resText;
                string ctx = $"\n\n(Продолжение задачи №{tid} «{t["title"]?.GetValue<string>()}».{(string.IsNullOrEmpty(prev) ? "" : " Итог предыдущего шага: " + prev)})";
                var r = await _win.Api.PostAsync("/api/tasks", new { project_id = pid, title = txt.Split('\n')[0], prompt = txt + ctx });
                int nextId = r?["id"]?.GetValue<int>() ?? 0;
                if (nextId > 0) _win.Navigate("task", nextId);
            };
            followSp.Children.Add(followBtn);
            sp.Children.Add(UiKit.Card(followSp));

            _bodyHost.Child = sp;
        }

        // ---------------- 4. ОЧЕРЕДЬ И РЕСУРСЫ ----------------
        private async Task RenderQueueOverviewAsync()
        {
            await _win.RefreshGlobalAsync();
            var tasks = await _win.Api.GetAsync("/api/tasks") as JsonArray ?? new JsonArray();
            var sp = new StackPanel { MaxWidth = 1040 };
            sp.Children.Add(UiKit.Title("Очередь задач и ресурсы ПК"));
            sp.Children.Add(UiKit.Muted("Единая очередь между всеми проектами: в один момент выполняется ровно одна задача и в памяти держится одна модель."));

            var topGrid = new Grid { Margin = new Thickness(0, 14, 0, 10) };
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            bool paused = _win.State?["settings"]?["queue_paused"]?.GetValue<string>() == "1";
            var runObj = _win.State?["running"] as JsonObject;
            string hold = _win.State?["hold"]?.GetValue<string>() ?? "";

            var qSp = new StackPanel();
            qSp.Children.Add(UiKit.SectionTitle("Состояние очереди"));
            qSp.Children.Add(new TextBlock
            {
                Text = runObj != null ? $"Сейчас выполняется: #{runObj["id"]} {runObj["title"]}" : "Сейчас ничего не выполняется",
                Margin = new Thickness(0, 0, 0, 6),
            });
            if (!string.IsNullOrEmpty(hold))
            {
                var ht = new TextBlock { Text = "Пауза по ресурсам: " + hold, Margin = new Thickness(0, 0, 0, 6) };
                ht.SetResourceReference(TextBlock.ForegroundProperty, "WarnBrush");
                qSp.Children.Add(ht);
            }
            var qBtn = UiKit.ActionButton(paused ? "Возобновить очередь" : "Приостановить очередь", paused ? "primary" : "default");
            qBtn.HorizontalAlignment = HorizontalAlignment.Left;
            qBtn.Click += async (_, _) => { await _win.Api.PostAsync("/api/queue/" + (paused ? "resume" : "pause")); await RenderQueueOverviewAsync(); };
            qSp.Children.Add(qBtn);
            var cLeft = UiKit.Card(qSp); Grid.SetColumn(cLeft, 0);
            topGrid.Children.Add(cLeft);

            var resSp = new StackPanel();
            resSp.Children.Add(UiKit.SectionTitle("Ресурсы компьютера"));
            if (_win.State?["resources"] is JsonObject r)
            {
                double cpu = r["cpu"]?.GetValue<double>() ?? 0;
                double ramFree = r["ramFreeGb"]?.GetValue<double>() ?? 0;
                double ramTot = Math.Max(1, r["ramTotalGb"]?.GetValue<double>() ?? 1);
                resSp.Children.Add(UiKit.Meter("Процессор", $"{cpu:0}%", cpu));
                resSp.Children.Add(UiKit.Meter("Оперативная память", $"занято {(ramTot - ramFree):0.0} из {ramTot:0.0} ГБ", 100.0 * (ramTot - ramFree) / ramTot));
                if (r["gpu"] is JsonObject g)
                {
                    double usedMb = g["usedMb"]?.GetValue<double>() ?? 0;
                    double totMb = Math.Max(1, g["totalMb"]?.GetValue<double>() ?? 1);
                    resSp.Children.Add(UiKit.Meter($"Видеопамять ({g["name"]?.GetValue<string>()})", $"{(usedMb / 1024):0.0} из {(totMb / 1024):0.0} ГБ · {g["temp"]}°C", 100.0 * usedMb / totMb));
                }
            }
            var cRight = UiKit.Card(resSp); Grid.SetColumn(cRight, 2);
            topGrid.Children.Add(cRight);
            sp.Children.Add(topGrid);

            // Очередь структурирована по проектам: название проекта + раскрытие истории и очереди внутри него
            sp.Children.Add(UiKit.SectionTitle("Очередь и история по проектам"));
            var projList = await _win.Api.GetAsync("/api/projects") as JsonArray ?? new JsonArray();
            var grouped = tasks.OfType<JsonObject>().GroupBy(t => t["project_id"]?.GetValue<int>() ?? 0).ToDictionary(g => g.Key, g => g.ToList());

            if (projList.Count == 0 && tasks.Count == 0)
            {
                sp.Children.Add(UiKit.Card(UiKit.Muted("Проектов и задач пока нет.")));
            }
            else
            {
                foreach (var p in projList.OfType<JsonObject>())
                {
                    int pid = p["id"]?.GetValue<int>() ?? 0;
                    string pname = p["name"]?.GetValue<string>() ?? "Проект";
                    var pTasks = grouped.TryGetValue(pid, out var list) ? list : new List<JsonObject>();
                    int qCnt = pTasks.Count(t => (t["status"]?.GetValue<string>() ?? "") is "queued" or "running" or "waiting");
                    int doneCnt = pTasks.Count(t => (t["status"]?.GetValue<string>() ?? "") == "done");

                    var innerArr = new JsonArray();
                    foreach (var it in pTasks) innerArr.Add(JsonNode.Parse(it.ToJsonString()));
                    var exp = new Expander
                    {
                        Header = $"{pname}  —  в очереди/работе: {qCnt}, готово: {doneCnt}, всего: {pTasks.Count}",
                        IsExpanded = qCnt > 0,
                        Content = new StackPanel { Margin = new Thickness(0, 8, 0, 0), Children = { BuildTaskListSection(innerArr, false, RenderQueueOverviewAsync) } },
                    };
                    sp.Children.Add(UiKit.Card(exp, new Thickness(14, 10, 14, 10), new Thickness(0, 0, 0, 8)));
                }
            }
            _bodyHost.Child = sp;
        }

        // ---------------- 5. ПАМЯТЬ ПРОЕКТОВ ----------------
        private async Task RenderGlobalMemoryAsync()
        {
            var sp = new StackPanel { MaxWidth = 1040 };
            sp.Children.Add(UiKit.Title("Память проектов"));
            sp.Children.Add(UiKit.Muted("Записи структурированы по проектам. Ненужные заметки можно удалить."));
            var host = new StackPanel { Margin = new Thickness(0, 12, 0, 0) };
            await BuildMemoryPanelAsync(host, null);
            sp.Children.Add(host);
            _bodyHost.Child = sp;
        }

        private async Task BuildMemoryPanelAsync(StackPanel host, int? projectId)
        {
            var searchBox = UiKit.InputBox();
            var listHost = new StackPanel();
            var projNames = _win.Projects.OfType<JsonObject>().ToDictionary(p => p["id"]?.GetValue<int>() ?? 0, p => p["name"]?.GetValue<string>() ?? "Проект");

            async Task LoadMemAsync()
            {
                string q = "/api/memory?" + (projectId.HasValue ? $"project={projectId.Value}&" : "") +
                           (string.IsNullOrWhiteSpace(searchBox.Text) ? "" : "q=" + Uri.EscapeDataString(searchBox.Text.Trim()));
                var arr = await _win.Api.GetAsync(q) as JsonArray ?? new JsonArray();
                listHost.Children.Clear();
                if (arr.Count == 0) { listHost.Children.Add(UiKit.Card(UiKit.Muted("Записей не найдено."))); return; }

                if (projectId.HasValue)
                {
                    foreach (var m in arr.OfType<JsonObject>())
                        listHost.Children.Add(BuildMemoryItemCard(m, LoadMemAsync));
                    return;
                }

                // Группировка памяти по проектам
                var groups = arr.OfType<JsonObject>().GroupBy(m => m["project_id"]?.GetValue<int>() ?? 0);
                foreach (var g in groups)
                {
                    string gName = g.Key == 0 ? "Общие заметки (без проекта)" : (projNames.TryGetValue(g.Key, out var n) ? n : $"Проект #{g.Key}");
                    var gStack = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
                    foreach (var m in g) gStack.Children.Add(BuildMemoryItemCard(m, LoadMemAsync));
                    var exp = new Expander { Header = $"{gName} ({g.Count()})", IsExpanded = true, Content = gStack };
                    listHost.Children.Add(UiKit.Card(exp, new Thickness(14, 10, 14, 10), new Thickness(0, 0, 0, 10)));
                }
            }

            var topCard = new StackPanel();
            var sRow = new DockPanel();
            var sBtn = UiKit.ActionButton("Найти"); sBtn.Margin = new Thickness(8, 0, 0, 0);
            sBtn.Click += async (_, _) => await LoadMemAsync();
            DockPanel.SetDock(sBtn, Dock.Right);
            sRow.Children.Add(sBtn);
            sRow.Children.Add(searchBox);
            topCard.Children.Add(sRow);

            var addExp = new Expander { Header = "Добавить заметку вручную", Margin = new Thickness(0, 8, 0, 0) };
            var addSp = new StackPanel { Margin = new Thickness(0, 6, 0, 0) };
            addSp.Children.Add(UiKit.Label("Заголовок"));
            var tInp = UiKit.InputBox(); addSp.Children.Add(tInp);
            addSp.Children.Add(UiKit.Label("Текст решения или договорённости"));
            var bInp = UiKit.InputBox("", multiline: true, minHeight: 70); addSp.Children.Add(bInp);
            var saveMem = UiKit.ActionButton("Сохранить заметку", "primary");
            saveMem.HorizontalAlignment = HorizontalAlignment.Left;
            saveMem.Margin = new Thickness(0, 8, 0, 0);
            saveMem.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(tInp.Text)) return;
                await _win.Api.PostAsync("/api/memory", new { project_id = projectId, title = tInp.Text.Trim(), body = bInp.Text.Trim() });
                tInp.Text = ""; bInp.Text = "";
                await LoadMemAsync();
            };
            addSp.Children.Add(saveMem);
            addExp.Content = addSp;
            topCard.Children.Add(addExp);

            host.Children.Add(UiKit.Card(topCard));
            host.Children.Add(listHost);
            await LoadMemAsync();
        }

        private FrameworkElement BuildMemoryItemCard(JsonObject m, Func<Task> reload)
        {
            int mid = m["id"]?.GetValue<int>() ?? 0;
            var itemSp = new StackPanel();
            var dp = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };
            var delBtn = UiKit.SmallButton("Удалить", "danger");
            delBtn.Click += async (_, _) => { await _win.Api.DeleteAsync("/api/memory/" + mid); await reload(); };
            DockPanel.SetDock(delBtn, Dock.Right);
            dp.Children.Add(delBtn);
            dp.Children.Add(new TextBlock { Text = $"{m["title"]?.GetValue<string>()}  ·  {FmtTime(m["ts"]?.GetValue<long>())}", FontWeight = FontWeights.SemiBold });
            itemSp.Children.Add(dp);
            itemSp.Children.Add(MarkdownRenderer.Render(m["body"]?.GetValue<string>() ?? ""));
            return UiKit.Card(itemSp, new Thickness(12, 10, 12, 10), new Thickness(0, 0, 0, 8));
        }

        private FrameworkElement BuildTaskListSection(JsonArray tasks, bool showProjectName, Func<Task> onReload)
        {
            var sp = new StackPanel();
            if (tasks.Count == 0)
            {
                sp.Children.Add(UiKit.Card(UiKit.Muted("Задач пока нет.")));
                return sp;
            }
            foreach (var t in tasks.OfType<JsonObject>())
            {
                int tid = t["id"]?.GetValue<int>() ?? 0;
                string status = t["status"]?.GetValue<string>() ?? "queued";
                string title = t["title"]?.GetValue<string>() ?? "";
                string projName = t["project"]?.GetValue<string>() ?? "";
                string err = t["error"]?.GetValue<string>() ?? "";

                var dp = new DockPanel();
                var btns = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                DockPanel.SetDock(btns, Dock.Right);

                void Btn(string act, string lbl, string kind = "default", bool isDel = false)
                {
                    var b = UiKit.SmallButton(lbl, kind);
                    b.Margin = new Thickness(4, 0, 0, 0);
                    b.Click += async (_, _) =>
                    {
                        try
                        {
                            if (isDel) await _win.Api.DeleteAsync("/api/tasks/" + tid);
                            else await _win.Api.PostAsync($"/api/tasks/{tid}/{act}");
                            await onReload();
                        }
                        catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                    };
                    btns.Children.Add(b);
                }

                btns.Children.Add(StatusBadge(status));
                if (status is "queued" or "running" or "waiting") { Btn("pause", "Пауза"); Btn("cancel", "Отмена", "danger"); }
                else if (status == "paused") { Btn("resume", "Продолжить", "primary"); }
                else if (status == "draft") { Btn("queue", "В очередь", "primary"); Btn("", "Удалить", "danger", true); }
                else if (status is "failed" or "cancelled") { Btn("retry", "Повторить"); Btn("", "Удалить", "danger", true); }
                else Btn("", "Удалить", "danger", true);

                var left = new StackPanel();
                left.Children.Add(new TextBlock { Text = $"#{tid}  {title}", FontWeight = FontWeights.SemiBold });
                string sub = (showProjectName && !string.IsNullOrEmpty(projName) ? projName + "  ·  " : "") + FmtTime(t["created_at"]?.GetValue<long>());
                if (!string.IsNullOrEmpty(err) && status != "done") sub += "  ·  " + (err.Length > 100 ? err.Substring(0, 100) + "…" : err);
                left.Children.Add(UiKit.Muted(sub, 12));
                dp.Children.Add(left);

                var card = UiKit.Card(dp, new Thickness(14, 9, 14, 9), new Thickness(0, 0, 0, 6));
                card.Cursor = Cursors.Hand;
                card.MouseLeftButtonUp += (_, e) => { if (e.OriginalSource is not Button) _win.Navigate("task", tid); };
                sp.Children.Add(card);
            }
            return sp;
        }
    }
}
