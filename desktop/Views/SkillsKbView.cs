using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using LocalAIDev.Core;
using Microsoft.Win32;

namespace LocalAIDev.Views
{
    public sealed class SkillsKbView : UserControl
    {
        private readonly MainWindow _win;
        private readonly Border _host = new Border();
        private string _section = "skills";
        private int? _selectedKbId;

        public SkillsKbView(MainWindow win)
        {
            _win = win;
            Content = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                Padding = new Thickness(26, 20, 26, 28),
                Content = _host,
            };
        }

        public async Task ShowSectionAsync(string section)
        {
            _section = section;
            var sp = new StackPanel { MaxWidth = 1080 };
            try
            {
                if (_section == "skills") await BuildSkillsAsync(sp);
                else await BuildKbAsync(sp);
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
            _host.Child = sp;
        }

        // ---------------- НАВЫКИ ----------------
        private async Task BuildSkillsAsync(StackPanel sp)
        {
            sp.Children.Add(UiKit.Title("Навыки и готовые инструкции"));
            sp.Children.Add(UiKit.Muted("Навык задаёт модели роль и правила. Включённые навыки для кода добавляются в каждое задание проекта автоматически."));

            // 1. В САМОМ ВЕРХУ: Скачать по ссылке + кнопка мини-окна поиска на GitHub
            var impSp = new StackPanel();
            var topHeaderDock = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            var ghModalBtn = UiKit.ActionButton("Найти навыки на GitHub", "primary", Icons.Spark);
            ghModalBtn.Click += (_, _) => OpenGithubSkillsBrowser();
            DockPanel.SetDock(ghModalBtn, Dock.Right);
            topHeaderDock.Children.Add(ghModalBtn);
            topHeaderDock.Children.Add(UiKit.SectionTitle("Скачать по ссылке или найти на GitHub"));
            impSp.Children.Add(topHeaderDock);

            var urlDock = new DockPanel();
            var urlInp = UiKit.InputBox();
            var urlBtn = UiKit.ActionButton("Импортировать по HTTPS");
            urlBtn.Margin = new Thickness(8, 0, 0, 0);
            urlBtn.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(urlInp.Text)) return;
                try
                {
                    var r = await _win.Api.PostAsync("/api/skills/import", new { url = urlInp.Text.Trim() });
                    _win.ShowToast($"Добавлено навыков: {r?["added"]} (выключены — проверьте текст и включите)");
                    await ShowSectionAsync("skills");
                }
                catch (Exception ex) { _win.ShowToast(ex.Message, true); }
            };
            DockPanel.SetDock(urlBtn, Dock.Right);
            urlDock.Children.Add(urlBtn);
            urlDock.Children.Add(urlInp);
            impSp.Children.Add(urlDock);
            sp.Children.Add(UiKit.Card(impSp, margin: new Thickness(0, 12, 0, 12)));

            var guideTask = _win.Api.GetAsync("/api/skills/guide");
            var skillsTask = _win.Api.GetAsync("/api/skills");
            await Task.WhenAll(guideTask, skillsTask);

            var guide = guideTask.Result as JsonObject;
            var skills = skillsTask.Result as JsonArray ?? new JsonArray();

            // 2. Короткие структурированные блоки в ряд: как устроены навыки
            if (guide != null)
            {
                sp.Children.Add(UiKit.SectionTitle($"Как работают навыки (бюджет для {guide["model"]}: до {guide["maxChars"]} симв.)"));
                var sections = (guide["sections"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().ToList();
                var rowGrid = new Grid { Margin = new Thickness(0, 2, 0, 12) };
                for (int i = 0; i < sections.Count; i++)
                {
                    if (i > 0) rowGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(10) });
                    rowGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                    var sec = sections[i];
                    var bSp = new StackPanel();
                    var titleTb = new TextBlock
                    {
                        Text = sec["title"]?.GetValue<string>() ?? "",
                        FontWeight = FontWeights.SemiBold,
                        FontSize = 13,
                        TextWrapping = TextWrapping.Wrap,
                        Margin = new Thickness(0, 0, 0, 4),
                    };
                    titleTb.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");
                    bSp.Children.Add(titleTb);
                    bSp.Children.Add(UiKit.Muted(sec["body"]?.GetValue<string>() ?? "", 12));
                    var card = UiKit.Card(bSp, new Thickness(12, 10, 12, 10), new Thickness(0));
                    Grid.SetColumn(card, i * 2);
                    rowGrid.Children.Add(card);
                }
                sp.Children.Add(rowGrid);

                // Готовые шаблоны
                sp.Children.Add(UiKit.SectionTitle("Готовые шаблоны — добавить в один клик"));
                foreach (var tpl in (guide["templates"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
                {
                    string tName = tpl["name"]?.GetValue<string>() ?? "";
                    string tDesc = tpl["description"]?.GetValue<string>() ?? "";
                    string tScope = tpl["scope"]?.GetValue<string>() ?? "both";
                    string tInst = tpl["instructions"]?.GetValue<string>() ?? "";

                    var tdp = new DockPanel();
                    var addTplBtn = UiKit.SmallButton("+ Добавить", "primary");
                    addTplBtn.Click += async (_, _) =>
                    {
                        await _win.Api.PostAsync("/api/skills", new { name = tName, description = tDesc, instructions = tInst, scope = tScope, enabled = true });
                        _win.ShowToast($"Шаблон «{tName}» добавлен");
                        await ShowSectionAsync("skills");
                    };
                    DockPanel.SetDock(addTplBtn, Dock.Right);
                    tdp.Children.Add(addTplBtn);
                    var tInfo = new StackPanel();
                    var tHead = new StackPanel { Orientation = System.Windows.Controls.Orientation.Horizontal };
                    tHead.Children.Add(ScopeIcon(tScope));
                    tHead.Children.Add(new TextBlock { Text = tName, FontWeight = FontWeights.SemiBold, FontSize = 13.5, VerticalAlignment = VerticalAlignment.Center });
                    tInfo.Children.Add(tHead);
                    tInfo.Children.Add(UiKit.Muted(tDesc, 12));
                    tdp.Children.Add(tInfo);
                    sp.Children.Add(UiKit.Card(tdp, new Thickness(12, 8, 12, 8), new Thickness(0, 0, 0, 6)));
                }
            }

            // 3. Форма создания / редактирования навыка
            int? editId = null;
            var formExp = new Expander { Header = "Создать или отредактировать свой навык", Margin = new Thickness(0, 6, 0, 0) };
            var fSp = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
            fSp.Children.Add(UiKit.Label("Название"));
            var fName = UiKit.InputBox(); fSp.Children.Add(fName);
            fSp.Children.Add(UiKit.Label("Короткое описание"));
            var fDesc = UiKit.InputBox(); fSp.Children.Add(fDesc);
            fSp.Children.Add(UiKit.Label("Где применяется"));
            var fScope = UiKit.Combo();
            fScope.Items.Add(new ComboBoxItem { Content = "Чат и код", Tag = "both", IsSelected = true });
            fScope.Items.Add(new ComboBoxItem { Content = "Только чат", Tag = "chat" });
            fScope.Items.Add(new ComboBoxItem { Content = "Только код", Tag = "code" });
            fSp.Children.Add(fScope);
            fSp.Children.Add(UiKit.Label("Инструкции для модели"));
            var fInst = UiKit.InputBox("", multiline: true, minHeight: 110); fSp.Children.Add(fInst);
            var fSave = UiKit.ActionButton("Сохранить навык", "primary");
            fSave.HorizontalAlignment = HorizontalAlignment.Left;
            fSave.Margin = new Thickness(0, 10, 0, 0);
            fSave.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(fName.Text) || string.IsNullOrWhiteSpace(fInst.Text)) return;
                string sc = (fScope.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "both";
                var payload = new { name = fName.Text.Trim(), description = fDesc.Text.Trim(), instructions = fInst.Text.Trim(), scope = sc, enabled = true };
                if (editId.HasValue) await _win.Api.PutAsync("/api/skills/" + editId.Value, payload);
                else await _win.Api.PostAsync("/api/skills", payload);
                _win.ShowToast("Навык сохранён");
                await ShowSectionAsync("skills");
            };
            fSp.Children.Add(fSave);
            formExp.Content = fSp;
            sp.Children.Add(UiKit.Card(formExp, margin: new Thickness(0, 8, 0, 12)));

            // 4. Список установленных навыков (исправлены кнопки Изменить/Удалить + вложенный блок инструкции)
            sp.Children.Add(UiKit.SectionTitle($"Ваши навыки ({skills.Count})"));
            foreach (var sk in skills.OfType<JsonObject>())
            {
                int sid = sk["id"]?.GetValue<int>() ?? 0;
                string sname = sk["name"]?.GetValue<string>() ?? "";
                string sdesc = sk["description"]?.GetValue<string>() ?? "";
                string sinst = sk["instructions"]?.GetValue<string>() ?? "";
                string sscope = sk["scope"]?.GetValue<string>() ?? "both";
                bool en = (sk["enabled"]?.GetValue<int>() ?? 0) == 1;

                var cardSp = new StackPanel();
                var top = new DockPanel();
                var actions = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                DockPanel.SetDock(actions, Dock.Right);

                var cb = new CheckBox { Content = "Включён", IsChecked = en, Margin = new Thickness(0, 0, 10, 0) };
                cb.Click += async (_, _) => { await _win.Api.PostAsync($"/api/skills/{sid}/toggle"); };
                var edBtn = UiKit.SmallButton("Изменить");
                edBtn.Margin = new Thickness(0, 0, 6, 0);
                edBtn.Click += (_, _) =>
                {
                    editId = sid;
                    fName.Text = sname; fDesc.Text = sdesc; fInst.Text = sinst;
                    fScope.SelectedIndex = sscope == "chat" ? 1 : sscope == "code" ? 2 : 0;
                    formExp.IsExpanded = true;
                    fName.Focus();
                };
                var delBtn = UiKit.SmallButton("Удалить", "danger");
                delBtn.Click += async (_, _) =>
                {
                    if (MessageBox.Show(_win, $"Удалить навык «{sname}»?", "Local AI Dev", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                    await _win.Api.DeleteAsync("/api/skills/" + sid);
                    await ShowSectionAsync("skills");
                };
                actions.Children.Add(cb);
                actions.Children.Add(edBtn);
                actions.Children.Add(delBtn);

                var headWrap = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
                headWrap.Children.Add(ScopeIcon(sscope));
                headWrap.Children.Add(new TextBlock { Text = sname, FontWeight = FontWeights.SemiBold, FontSize = 14, VerticalAlignment = VerticalAlignment.Center });
                top.Children.Add(actions);
                top.Children.Add(headWrap);
                cardSp.Children.Add(top);
                if (!string.IsNullOrEmpty(sdesc)) cardSp.Children.Add(UiKit.Muted(sdesc, 12.5));

                // Вложенный блок с текстом инструкции внутри Expander
                var innerBox = new Border
                {
                    CornerRadius = new CornerRadius(8),
                    BorderThickness = new Thickness(1),
                    Padding = new Thickness(10, 8, 10, 8),
                    Margin = new Thickness(0, 6, 0, 0),
                    Child = UiKit.SelectableText(sinst, mono: true),
                };
                innerBox.SetResourceReference(Border.BackgroundProperty, "BgBrush");
                innerBox.SetResourceReference(Border.BorderBrushProperty, "LineBrush");

                var instExp = new Expander
                {
                    Header = $"Текст инструкции ({sinst.Length} симв.)",
                    Margin = new Thickness(0, 6, 0, 0),
                    Content = innerBox,
                };
                cardSp.Children.Add(instExp);

                sp.Children.Add(UiKit.Card(cardSp));
            }
        }

        // Встроенный браузер навыков на GitHub (внутри окна приложения с затемнением заднего фона)
        private void OpenGithubSkillsBrowser()
        {
            var root = new DockPanel { Width = 740, Height = 540 };
            var topSp = new StackPanel();
            var hdrDock = new DockPanel();
            var closeBtn = UiKit.SmallButton("✕ Закрыть");
            closeBtn.Click += (_, _) => _win.CloseModalOverlay();
            DockPanel.SetDock(closeBtn, Dock.Right);
            hdrDock.Children.Add(closeBtn);
            hdrDock.Children.Add(UiKit.Title("Браузер навыков на GitHub", 17));
            topSp.Children.Add(hdrDock);

            var filterRow = new DockPanel { Margin = new Thickness(0, 8, 0, 6) };
            var sortCombo = UiKit.Combo(); sortCombo.Width = 220; sortCombo.Margin = new Thickness(8, 0, 0, 0);
            sortCombo.Items.Add(new ComboBoxItem { Content = "Звёзды: больше → меньше", Tag = "stars-desc", IsSelected = true });
            sortCombo.Items.Add(new ComboBoxItem { Content = "Звёзды: меньше → больше", Tag = "stars-asc" });
            sortCombo.Items.Add(new ComboBoxItem { Content = "Недавно обновлённые", Tag = "new" });
            DockPanel.SetDock(sortCombo, Dock.Right);

            var searchBtn = UiKit.ActionButton("Найти", "primary"); searchBtn.Margin = new Thickness(8, 0, 0, 0);
            DockPanel.SetDock(searchBtn, Dock.Right);

            var qBox = UiKit.InputBox();
            filterRow.Children.Add(sortCombo);
            filterRow.Children.Add(searchBtn);
            filterRow.Children.Add(qBox);
            topSp.Children.Add(filterRow);

            var showAllCb = new CheckBox { Content = "Показывать также неподходящие по размеру или с MCP/computer-use", IsChecked = false };
            var infoLbl = UiKit.Muted("Загрузка каталога…", 12);
            topSp.Children.Add(showAllCb);
            topSp.Children.Add(infoLbl);

            DockPanel.SetDock(topSp, Dock.Top);
            root.Children.Add(topSp);

            var listSp = new StackPanel { Margin = new Thickness(0, 10, 0, 0) };
            root.Children.Add(new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Content = listSp });

            var items = new List<JsonObject>();
            int maxChars = 5000;

            void Paint()
            {
                listSp.Children.Clear();
                string sortKey = (sortCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "stars-desc";
                bool showAll = showAllCb.IsChecked == true;

                bool IsFit(JsonObject x) =>
                    (x["skill"]?.GetValue<bool>() ?? false) &&
                    (x["size"]?.GetValue<int>() ?? 999999) <= maxChars &&
                    !(x["heavy"]?.GetValue<bool>() ?? false);

                IEnumerable<JsonObject> filtered = showAll ? items : items.Where(IsFit);
                filtered = sortKey switch
                {
                    "stars-asc" => filtered.OrderBy(x => x["stars"]?.GetValue<int>() ?? 0),
                    "new" => filtered.OrderByDescending(x => x["updated"]?.GetValue<string>() ?? ""),
                    _ => filtered.OrderByDescending(x => x["stars"]?.GetValue<int>() ?? 0),
                };

                var list = filtered.ToList();
                if (list.Count == 0)
                {
                    listSp.Children.Add(UiKit.Card(UiKit.Muted("Подходящих навыков не найдено. Попробуйте другой запрос или включите показ всех результатов.")));
                    return;
                }

                foreach (var x in list)
                {
                    string repo = x["repo"]?.GetValue<string>() ?? "";
                    string branch = x["branch"]?.GetValue<string>() ?? "main";
                    int stars = x["stars"]?.GetValue<int>() ?? 0;
                    string desc = x["description"]?.GetValue<string>() ?? "Без описания";
                    bool hasSkill = x["skill"]?.GetValue<bool>() ?? false;
                    bool fit = IsFit(x);

                    var dp = new DockPanel();
                    var instBtn = UiKit.SmallButton("Установить", fit ? "primary" : "default");
                    instBtn.Click += async (_, _) =>
                    {
                        instBtn.IsEnabled = false;
                        try
                        {
                            await _win.Api.PostAsync("/api/skills/install-repo", new { repo, branch });
                            instBtn.Content = "Установлен";
                            _win.ShowToast($"Навык из {repo} установлен (выключен)");
                            await ShowSectionAsync("skills");
                        }
                        catch (Exception ex) { instBtn.IsEnabled = true; _win.ShowToast(ex.Message, true); }
                    };
                    DockPanel.SetDock(instBtn, Dock.Right);
                    dp.Children.Add(instBtn);

                    var left = new StackPanel();
                    var head = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
                    head.Children.Add(new TextBlock { Text = $"{repo}  ★ {stars}", FontWeight = FontWeights.SemiBold });
                    head.Children.Add(UiKit.Badge(fit ? "подходит" : hasSkill ? "крупный / MCP" : "нет SKILL.md", fit ? "OkBrush" : "WarnBrush"));
                    left.Children.Add(head);
                    left.Children.Add(UiKit.Muted(desc, 12));
                    dp.Children.Add(left);

                    listSp.Children.Add(UiKit.Card(dp, new Thickness(12, 9, 12, 9), new Thickness(0, 0, 0, 6)));
                }
            }

            async Task SearchAsync()
            {
                infoLbl.Text = "Поиск на GitHub…";
                try
                {
                    var r = await _win.Api.GetAsync("/api/skills/search?q=" + Uri.EscapeDataString(qBox.Text.Trim())) as JsonObject;
                    maxChars = r?["maxChars"]?.GetValue<int>() ?? 5000;
                    string model = r?["model"]?.GetValue<string>() ?? "";
                    items = (r?["items"] as JsonArray ?? new JsonArray()).OfType<JsonObject>().ToList();
                    infoLbl.Text = $"Модель: {model} · лимит навыка до {maxChars} симв. · найдено: {items.Count}";
                    Paint();
                }
                catch (Exception ex) { infoLbl.Text = "Ошибка: " + ex.Message; }
            }

            searchBtn.Click += async (_, _) => await SearchAsync();
            sortCombo.SelectionChanged += (_, _) => Paint();
            showAllCb.Click += (_, _) => Paint();
            qBox.KeyDown += async (_, e) => { if (e.Key == System.Windows.Input.Key.Enter) await SearchAsync(); };

            _win.ShowModalOverlay(root);
            qBox.Focus();
            _ = SearchAsync();
        }

        private static FrameworkElement ScopeIcon(string s)
        {
            string icon = s == "chat" ? Icons.Chat : s == "code" ? Icons.Code : Icons.Spark;
            string tip = s == "chat" ? "Только чат" : s == "code" ? "Только код" : "Чат и код";
            var b = new Border
            {
                Width = 26,
                Height = 26,
                CornerRadius = new CornerRadius(7),
                BorderThickness = new Thickness(1),
                Margin = new Thickness(0, 0, 8, 0),
                ToolTip = tip,
                Cursor = System.Windows.Input.Cursors.Help,
                Child = UiKit.Icon(icon, 14, s == "code" ? "AccentBrush" : s == "chat" ? "OkBrush" : "TextBrush"),
            };
            b.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            b.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            return b;
        }

        // ---------------- БАЗЫ ЗНАНИЙ ----------------
        private async Task BuildKbAsync(StackPanel sp)
        {
            sp.Children.Add(UiKit.Title("Базы знаний"));
            sp.Children.Add(UiKit.Muted("Загрузите текстовые документы, заметки или целую папку. Поиск идёт по смыслу (если выбрана модель эмбеддингов) или по словам (FTS5)."));

            // Быстрое создание / импорт базы знаний в 1 клик
            var quickRow = new WrapPanel { Margin = new Thickness(0, 10, 0, 4) };
            var quickDirBtn = UiKit.ActionButton("⚡ Быстрая база из папки…", "primary");
            quickDirBtn.Margin = new Thickness(0, 0, 8, 6);
            quickDirBtn.ToolTip = "Выберите папку — база знаний создастся автоматически с именем папки и наполнится файлами";
            quickDirBtn.Click += async (_, _) =>
            {
                var dlg = new OpenFolderDialog { Title = "Выберите папку для быстрой базы знаний" };
                if (dlg.ShowDialog(_win) == true)
                {
                    string name = Path.GetFileName(dlg.FolderName.TrimEnd('\\', '/'));
                    if (string.IsNullOrWhiteSpace(name)) name = "База знаний";
                    var kbRes = await _win.Api.PostAsync("/api/kbs", new { name });
                    int kid = kbRes?["id"]?.GetValue<int>() ?? 0;
                    if (kid > 0)
                    {
                        var r = await _win.Api.PostAsync($"/api/kbs/{kid}/import-folder", new { path = dlg.FolderName });
                        _selectedKbId = kid;
                        _win.ShowToast($"База «{name}» создана: добавлено {r?["added"]} док.");
                        await ShowSectionAsync("kb");
                    }
                }
            };
            var quickFilesBtn = UiKit.ActionButton("⚡ Быстрая база из файлов…");
            quickFilesBtn.Margin = new Thickness(0, 0, 0, 6);
            quickFilesBtn.ToolTip = "Выберите файлы — база знаний создастся автоматически";
            quickFilesBtn.Click += async (_, _) =>
            {
                var dlg = new OpenFileDialog { Multiselect = true, Title = "Выберите файлы для быстрой базы знаний" };
                if (dlg.ShowDialog(_win) == true && dlg.FileNames.Length > 0)
                {
                    string name = Path.GetFileNameWithoutExtension(dlg.FileNames[0]);
                    if (string.IsNullOrWhiteSpace(name)) name = "Быстрая база";
                    var kbRes = await _win.Api.PostAsync("/api/kbs", new { name });
                    int kid = kbRes?["id"]?.GetValue<int>() ?? 0;
                    if (kid > 0)
                    {
                        int n = 0;
                        foreach (var f in dlg.FileNames)
                        {
                            try { await _win.Api.PostAsync($"/api/kbs/{kid}/docs", new { name = Path.GetFileName(f), text = await File.ReadAllTextAsync(f) }); n++; }
                            catch { }
                        }
                        _selectedKbId = kid;
                        _win.ShowToast($"База «{name}» создана: загружено {n} файл(ов)");
                        await ShowSectionAsync("kb");
                    }
                }
            };
            quickRow.Children.Add(quickDirBtn);
            quickRow.Children.Add(quickFilesBtn);
            sp.Children.Add(quickRow);

            var kbs = await _win.Api.GetAsync("/api/kbs") as JsonArray ?? new JsonArray();
            if (!_selectedKbId.HasValue && kbs.Count > 0)
                _selectedKbId = kbs[0]?["id"]?.GetValue<int>();

            var grid = new Grid { Margin = new Thickness(0, 12, 0, 0) };
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(280) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var leftSp = new StackPanel();
            leftSp.Children.Add(UiKit.Label("Новая база знаний"));
            var kbNameInp = UiKit.InputBox();
            leftSp.Children.Add(kbNameInp);
            var kbCreateBtn = UiKit.ActionButton("Создать базу", "primary");
            kbCreateBtn.Margin = new Thickness(0, 8, 0, 12);
            kbCreateBtn.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(kbNameInp.Text)) return;
                var r = await _win.Api.PostAsync("/api/kbs", new { name = kbNameInp.Text.Trim() });
                _selectedKbId = r?["id"]?.GetValue<int>();
                await ShowSectionAsync("kb");
            };
            leftSp.Children.Add(kbCreateBtn);

            foreach (var k in kbs.OfType<JsonObject>())
            {
                int kid = k["id"]?.GetValue<int>() ?? 0;
                var b = UiKit.ActionButton($"{k["name"]?.GetValue<string>()} ({k["docs"]} док.)", _selectedKbId == kid ? "primary" : "default");
                b.HorizontalContentAlignment = HorizontalAlignment.Left;
                b.Margin = new Thickness(0, 0, 0, 6);
                b.Click += async (_, _) => { _selectedKbId = kid; await ShowSectionAsync("kb"); };
                leftSp.Children.Add(b);
            }
            var cLeft = UiKit.Card(leftSp); Grid.SetColumn(cLeft, 0);
            grid.Children.Add(cLeft);

            var rightSp = new StackPanel();
            if (!_selectedKbId.HasValue)
            {
                rightSp.Children.Add(UiKit.Card(UiKit.Muted("Создайте базу знаний слева.")));
            }
            else
            {
                var detail = await _win.Api.GetAsync("/api/kbs/" + _selectedKbId.Value) as JsonObject;
                var kbObj = detail?["kb"] as JsonObject;
                var docs = detail?["docs"] as JsonArray ?? new JsonArray();

                var headDock = new DockPanel { Margin = new Thickness(0, 0, 0, 10) };
                var delKbBtn = UiKit.SmallButton("Удалить базу", "danger");
                delKbBtn.Click += async (_, _) =>
                {
                    if (MessageBox.Show(_win, "Удалить эту базу знаний со всеми документами?", "Local AI Dev", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                    await _win.Api.DeleteAsync("/api/kbs/" + _selectedKbId.Value);
                    _selectedKbId = null;
                    await ShowSectionAsync("kb");
                };
                DockPanel.SetDock(delKbBtn, Dock.Right);
                headDock.Children.Add(delKbBtn);
                headDock.Children.Add(UiKit.SectionTitle(kbObj?["name"]?.GetValue<string>() ?? "База знаний"));
                rightSp.Children.Add(headDock);

                var addSp = new StackPanel();
                var upRow = new WrapPanel { Margin = new Thickness(0, 0, 0, 10) };
                var pickFilesBtn = UiKit.ActionButton("Загрузить текстовые файлы…", "primary");
                pickFilesBtn.Margin = new Thickness(0, 0, 8, 0);
                pickFilesBtn.Click += async (_, _) =>
                {
                    var dlg = new OpenFileDialog { Multiselect = true, Title = "Выберите текстовые файлы (txt, md, json, csv, код)" };
                    if (dlg.ShowDialog(_win) == true)
                    {
                        int n = 0;
                        foreach (var f in dlg.FileNames)
                        {
                            try { await _win.Api.PostAsync($"/api/kbs/{_selectedKbId.Value}/docs", new { name = Path.GetFileName(f), text = await File.ReadAllTextAsync(f) }); n++; }
                            catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                        }
                        if (n > 0) _win.ShowToast($"Добавлено файлов: {n}");
                        await ShowSectionAsync("kb");
                    }
                };
                var pickDirBtn = UiKit.ActionButton("Импортировать целую папку…");
                pickDirBtn.Click += async (_, _) =>
                {
                    var dlg = new OpenFolderDialog { Title = "Импорт папки с документами в базу знаний" };
                    if (dlg.ShowDialog(_win) == true)
                    {
                        var r = await _win.Api.PostAsync($"/api/kbs/{_selectedKbId.Value}/import-folder", new { path = dlg.FolderName });
                        _win.ShowToast($"Импортировано: {r?["added"]}, пропущено: {r?["skipped"]}");
                        await ShowSectionAsync("kb");
                    }
                };
                upRow.Children.Add(pickFilesBtn);
                upRow.Children.Add(pickDirBtn);
                addSp.Children.Add(upRow);

                addSp.Children.Add(UiKit.Label("Или вставить текст заметки напрямую"));
                var docTitle = UiKit.InputBox("Заметка");
                docTitle.Margin = new Thickness(0, 0, 0, 6);
                var docText = UiKit.InputBox("", multiline: true, minHeight: 80);
                var addTxtBtn = UiKit.SmallButton("Добавить текст", "primary");
                addTxtBtn.HorizontalAlignment = HorizontalAlignment.Left;
                addTxtBtn.Margin = new Thickness(0, 6, 0, 0);
                addTxtBtn.Click += async (_, _) =>
                {
                    if (string.IsNullOrWhiteSpace(docText.Text)) return;
                    await _win.Api.PostAsync($"/api/kbs/{_selectedKbId.Value}/docs", new { name = docTitle.Text.Trim(), text = docText.Text });
                    _win.ShowToast("Документ добавлен");
                    await ShowSectionAsync("kb");
                };
                addSp.Children.Add(docTitle);
                addSp.Children.Add(docText);
                addSp.Children.Add(addTxtBtn);
                rightSp.Children.Add(UiKit.Card(addSp));

                var testSp = new StackPanel();
                var sDock = new DockPanel();
                var qInp = UiKit.InputBox();
                var sRes = new StackPanel { Margin = new Thickness(0, 8, 0, 0) };
                var sBtn = UiKit.SmallButton("Проверить поиск");
                sBtn.Margin = new Thickness(8, 0, 0, 0);
                sBtn.Click += async (_, _) =>
                {
                    var hits = await _win.Api.PostAsync($"/api/kbs/{_selectedKbId.Value}/search", new { q = qInp.Text.Trim() }) as JsonArray ?? new JsonArray();
                    sRes.Children.Clear();
                    if (hits.Count == 0) sRes.Children.Add(UiKit.Muted("Совпадений не найдено."));
                    foreach (var h in hits.OfType<JsonObject>())
                        sRes.Children.Add(UiKit.SelectableText($"[{h["doc"]}] {h["text"]?.GetValue<string>()}", mono: true));
                };
                DockPanel.SetDock(sBtn, Dock.Right);
                sDock.Children.Add(sBtn);
                sDock.Children.Add(qInp);
                testSp.Children.Add(sDock);
                testSp.Children.Add(sRes);

                string embModel = _win.State?["settings"]?["embed_model"]?.GetValue<string>() ?? "";
                if (!string.IsNullOrEmpty(embModel))
                {
                    var embBtn = UiKit.SmallButton($"Построить эмбеддинги ({embModel})");
                    embBtn.HorizontalAlignment = HorizontalAlignment.Left;
                    embBtn.Margin = new Thickness(0, 8, 0, 0);
                    embBtn.Click += async (_, _) =>
                    {
                        _win.ShowToast("Строю эмбеддинги…");
                        var r = await _win.Api.PostAsync($"/api/kbs/{_selectedKbId.Value}/embed");
                        _win.ShowToast($"Готово, обработано фрагментов: {r?["embedded"]}");
                    };
                    testSp.Children.Add(embBtn);
                }
                rightSp.Children.Add(UiKit.Card(testSp));

                rightSp.Children.Add(UiKit.SectionTitle($"Документы ({docs.Count})"));
                foreach (var d in docs.OfType<JsonObject>())
                {
                    int did = d["id"]?.GetValue<int>() ?? 0;
                    var ddp = new DockPanel();
                    var rm = UiKit.SmallButton("Удалить", "danger");
                    rm.Click += async (_, _) => { await _win.Api.DeleteAsync("/api/kb-docs/" + did); await ShowSectionAsync("kb"); };
                    DockPanel.SetDock(rm, Dock.Right);
                    ddp.Children.Add(rm);
                    ddp.Children.Add(new TextBlock { Text = $"{d["name"]?.GetValue<string>()}  ·  {d["size"]} симв.  ·  {d["chunks"]} фрагм." });
                    rightSp.Children.Add(UiKit.Card(ddp, new Thickness(12, 8, 12, 8), new Thickness(0, 0, 0, 6)));
                }
            }
            Grid.SetColumn(rightSp, 2);
            grid.Children.Add(rightSp);
            sp.Children.Add(grid);
        }
    }
}
