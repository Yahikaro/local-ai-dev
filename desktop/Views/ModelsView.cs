using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using LocalAIDev.Core;

namespace LocalAIDev.Views
{
    public sealed class ModelsView : UserControl
    {
        private readonly MainWindow _win;
        private readonly Border _host = new Border();
        private string _tab = "hw";
        private TextBlock? _pullStatusText;

        private static readonly (string Key, string Label, string Type, string Def, string Hint)[] ExtraParams =
        {
            ("top_p", "Разнообразие ответа (top_p)", "f", "0.9", "Меньше — строже и предсказуемее. Для кода обычно 0.8–0.95."),
            ("top_k", "Число вариантов слова (top_k)", "i", "40", "Сколько самых вероятных токенов рассматривать на шаге."),
            ("repeat_penalty", "Штраф за повторы (repeat_penalty)", "f", "1.1", "Выше 1.3 может портить синтаксис кода."),
            ("seed", "Воспроизводимость (seed)", "i", "42", "Фиксированное зерно случайности для одинаковых ответов."),
            ("stop", "Стоп-строки (stop, через |)", "s", "", "На этих строках генерация остановится."),
            ("min_p", "Отсев маловероятных (min_p)", "f", "0.0", "Порог вероятности относительно лучшего токена."),
            ("repeat_last_n", "Окно памяти повторов (repeat_last_n)", "i", "64", "0 выключает, -1 — весь контекст."),
            ("presence_penalty", "Поощрение новых тем (presence_penalty)", "f", "0", "От -2 до 2."),
            ("frequency_penalty", "Штраф за частоту слов (frequency_penalty)", "f", "0", "От -2 до 2."),
            ("typical_p", "Типичность слов (typical_p)", "f", "1", "1 — выключено."),
            ("mirostat", "Режим Mirostat (0/1/2)", "i", "0", "0 — выключен."),
            ("mirostat_tau", "Mirostat: цель (mirostat_tau)", "f", "5.0", "Меньше — связнее текст."),
            ("mirostat_eta", "Mirostat: скорость (mirostat_eta)", "f", "0.1", "Скорость адаптации."),
            ("num_batch", "Размер пакета (num_batch)", "i", "512", "Больше — быстрее разбор промпта, но выше расход памяти."),
            ("num_thread", "Потоки процессора (num_thread)", "i", "6", "Обычно равно числу физических ядер CPU."),
            ("num_gpu", "Слоёв на GPU (num_gpu)", "i", "20", "Осторожно: лучше оставить автовыбор Ollama."),
        };

        public ModelsView(MainWindow win)
        {
            _win = win;
            Content = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                Padding = new Thickness(26, 38, 26, 28),
                Content = _host,
            };
        }

        public void OnPullProgress(JsonObject ev)
        {
            if (_pullStatusText == null) return;
            string name = ev["name"]?.GetValue<string>() ?? "";
            string st = ev["status"]?.GetValue<string>() ?? "";
            if (st == "error") _pullStatusText.Text = $"Ошибка загрузки {name}: {ev["error"]?.GetValue<string>()}";
            else if (st == "done")
            {
                _pullStatusText.Text = $"Готово: модель {name} установлена.";
                _win.ShowToast("Модель загружена: " + name);
                _ = RefreshAsync();
            }
            else
            {
                double tot = ev["total"]?.GetValue<double>() ?? 0;
                double comp = ev["completed"]?.GetValue<double>() ?? 0;
                string pct = tot > 0 ? $" ({Math.Round(100 * comp / tot)}%)" : "";
                _pullStatusText.Text = $"{name}: {st}{pct}";
            }
        }

        public async Task RefreshAsync()
        {
            var sp = new StackPanel { MaxWidth = 1080 };
            sp.Children.Add(UiKit.Title("Модели, железо и параметры"));
            sp.Children.Add(UiKit.Muted("Управление моделями Ollama, эстафетой зрения, профилями настроек и мониторингом."));

            var nav = new WrapPanel { Margin = new Thickness(0, 10, 0, 14) };
            foreach (var (k, lbl) in new[] { ("hw", "Железо и модели"), ("params", "Параметры генерации (16)"), ("usage", "Статистика"), ("logs", "Системный журнал") })
            {
                var b = UiKit.SmallButton(lbl, _tab == k ? "primary" : "default");
                b.Margin = new Thickness(0, 0, 6, 6);
                string copy = k;
                b.Click += async (_, _) => { _tab = copy; await RefreshAsync(); };
                nav.Children.Add(b);
            }
            sp.Children.Add(nav);

            try
            {
                if (_tab == "hw") await BuildHwSectionAsync(sp);
                else if (_tab == "params") await BuildParamsSectionAsync(sp);
                else if (_tab == "usage") await BuildUsageSectionAsync(sp);
                else await BuildLogsSectionAsync(sp);
            }
            catch (Exception ex) { _win.ShowToast(ex.Message, true); }

            _host.Child = sp;
        }

        private async Task BuildHwSectionAsync(StackPanel sp)
        {
            var d = await _win.Api.GetAsync("/api/hw") as JsonObject;
            if (d == null) return;

            if (d["ok"]?.GetValue<bool>() != true)
            {
                var errCard = new StackPanel();
                var et = new TextBlock { Text = d["error"]?.GetValue<string>() ?? "Ollama недоступна", FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap };
                et.SetResourceReference(TextBlock.ForegroundProperty, "BadBrush");
                errCard.Children.Add(et);
                var startBtn = UiKit.ActionButton("Запустить Ollama сейчас", "primary");
                startBtn.HorizontalAlignment = HorizontalAlignment.Left;
                startBtn.Margin = new Thickness(0, 10, 0, 0);
                startBtn.Click += async (_, _) =>
                {
                    startBtn.IsEnabled = false;
                    try
                    {
                        var r = await _win.Api.PostAsync("/api/ollama/start");
                        bool ok = r?["up"]?.GetValue<bool>() ?? false;
                        _win.ShowToast(ok ? "Ollama запущена" : "Не удалось запустить Ollama — проверьте установку", !ok);
                        await _win.RefreshGlobalAsync();
                        await RefreshAsync();
                    }
                    catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                    finally { startBtn.IsEnabled = true; }
                };
                errCard.Children.Add(startBtn);
                sp.Children.Add(UiKit.Card(errCard));
            }

            var hw = d["hw"] as JsonObject;
            var models = d["models"] as JsonArray ?? new JsonArray();
            var profiles = d["profiles"] as JsonArray ?? new JsonArray();
            var catalog = d["catalog"] as JsonArray ?? new JsonArray();
            string active = d["active"]?.GetValue<string>() ?? "";
            string curVision = _win.State?["settings"]?["vision_model"]?.GetValue<string>() ?? "";

            // Железо + Эстафета зрения
            var topGrid = new Grid();
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(14) });
            topGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.15, GridUnitType.Star) });

            var hwSp = new StackPanel();
            hwSp.Children.Add(UiKit.SectionTitle("Ваше оборудование"));
            var gpuObj = hw?["gpu"] as JsonObject;
            hwSp.Children.Add(UiKit.SelectableText(
                $"Процессор: {hw?["cpu"]?.GetValue<string>()} ({hw?["cores"]} потоков)\n" +
                $"ОЗУ: {hw?["ramGb"]} ГБ (свободно {hw?["freeRamGb"]} ГБ)\n" +
                $"Видеокарта: {(gpuObj != null ? $"{gpuObj["name"]}, {gpuObj["vramGb"]} ГБ VRAM" : "NVIDIA GPU не обнаружена (работа на CPU)")}"));
            var unlAllBtn = UiKit.SmallButton("Освободить память (выгрузить модель)");
            unlAllBtn.HorizontalAlignment = HorizontalAlignment.Left;
            unlAllBtn.Margin = new Thickness(0, 10, 0, 0);
            unlAllBtn.Click += async (_, _) => { await _win.Api.PostAsync("/api/models/unload"); _win.ShowToast("Память освобождена"); await _win.RefreshGlobalAsync(); };
            hwSp.Children.Add(unlAllBtn);
            var cHw = UiKit.Card(hwSp); Grid.SetColumn(cHw, 0);
            topGrid.Children.Add(cHw);

            // Двухмодельная эстафета зрения
            var visSp = new StackPanel();
            visSp.Children.Add(UiKit.SectionTitle("Эстафета зрения и анализа скриншотов"));
            visSp.Children.Add(UiKit.Muted("Если основная кодовая модель не видит картинки, выберите вторую модель со зрением (например qwen2.5vl:7b). При анализе фото или скриншота сайта основная модель полностью выгружается из VRAM, модель зрения описывает фото и находит ошибки, выгружается, и основная модель продолжает с того же шага."));
            var vmCombo = UiKit.Combo();
            vmCombo.Margin = new Thickness(0, 8, 0, 8);
            vmCombo.Items.Add(new ComboBoxItem { Content = "Автовыбор среди установленных vision-моделей", Tag = "" });
            int selVm = 0, vIdx = 1;
            foreach (var m in models.OfType<JsonObject>())
            {
                string mn = m["name"]?.GetValue<string>() ?? "";
                bool isVis = m["vision"]?.GetValue<bool>() ?? false;
                vmCombo.Items.Add(new ComboBoxItem { Content = mn + (isVis ? "  [есть зрение]" : ""), Tag = mn });
                if (mn == curVision) selVm = vIdx;
                vIdx++;
            }
            vmCombo.SelectedIndex = selVm;

            var visRow = new WrapPanel();
            var saveVmBtn = UiKit.SmallButton("Сохранить модель зрения", "primary");
            saveVmBtn.Margin = new Thickness(0, 0, 8, 0);
            saveVmBtn.Click += async (_, _) =>
            {
                string picked = (vmCombo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
                await _win.Api.PutAsync("/api/settings", new { vision_model = picked });
                await _win.RefreshGlobalAsync();
                _win.ShowToast(string.IsNullOrEmpty(picked) ? "Включён автопоиск модели зрения" : "Модель зрения: " + picked);
            };
            visRow.Children.Add(saveVmBtn);

            bool anyVisInstalled = models.OfType<JsonObject>().Any(m => m["vision"]?.GetValue<bool>() == true);
            if (!anyVisInstalled)
            {
                var pullVl = UiKit.SmallButton("Скачать qwen2.5vl:7b (≈6 ГБ)");
                pullVl.Click += async (_, _) =>
                {
                    await _win.Api.PostAsync("/api/models/pull", new { name = "qwen2.5vl:7b" });
                    _win.ShowToast("Начата загрузка qwen2.5vl:7b");
                };
                visRow.Children.Add(pullVl);
            }
            visSp.Children.Add(vmCombo);
            visSp.Children.Add(visRow);
            var cVis = UiKit.Card(visSp); Grid.SetColumn(cVis, 2);
            topGrid.Children.Add(cVis);
            sp.Children.Add(topGrid);

            // Установленные модели
            sp.Children.Add(UiKit.SectionTitle("Установленные модели в Ollama"));
            if (models.Count == 0)
                sp.Children.Add(UiKit.Card(UiKit.Muted("Установленных моделей пока нет. Скачайте модель из каталога ниже.")));
            else
            {
                foreach (var m in models.OfType<JsonObject>())
                {
                    string mn = m["name"]?.GetValue<string>() ?? "";
                    double sizeGb = (m["size"]?.GetValue<double>() ?? 0) / Math.Pow(2, 30);
                    bool isVis = m["vision"]?.GetValue<bool>() ?? false;
                    bool hasTools = m["tools"]?.GetValue<bool>() ?? true;
                    string fitTxt = m["now"]?["text"]?.GetValue<string>() ?? "";
                    string fitLvl = m["now"]?["level"]?.GetValue<string>() ?? "split";
                    int recCtx = m["rec"]?["num_ctx"]?.GetValue<int>() ?? 8192;

                    var dp = new DockPanel();
                    var btns = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
                    DockPanel.SetDock(btns, Dock.Right);

                    var autoBtn = UiKit.SmallButton("Подобрать и выбрать", mn == active ? "default" : "primary");
                    autoBtn.Margin = new Thickness(4, 0, 0, 0);
                    autoBtn.Click += async (_, _) =>
                    {
                        var r = await _win.Api.PostAsync("/api/hw/autotune", new { name = mn });
                        _win.ShowToast($"Выбрана {mn}, контекст {r?["num_ctx"]}. Прежние настройки сохранены в профиль.");
                        await _win.RefreshGlobalAsync();
                        await RefreshAsync();
                    };
                    btns.Children.Add(autoBtn);

                    var delBtn = UiKit.SmallButton("Удалить", "danger");
                    delBtn.Margin = new Thickness(4, 0, 0, 0);
                    delBtn.Click += async (_, _) =>
                    {
                        if (MessageBox.Show(_win, $"Удалить модель {mn} с диска? Её придётся скачивать заново.", "Local AI Dev", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
                        try
                        {
                            if (d["ok"]?.GetValue<bool>() != true)
                            {
                                _win.ShowToast("Запускаю Ollama для удаления модели…");
                                var st = await _win.Api.PostAsync("/api/ollama/start");
                                if (st?["up"]?.GetValue<bool>() != true)
                                {
                                    _win.ShowToast("Не удалось запустить Ollama", true);
                                    return;
                                }
                            }
                            await _win.Api.PostAsync("/api/models/delete", new { name = mn, confirm = true });
                            _win.ShowToast("Модель удалена: " + mn);
                            await _win.RefreshGlobalAsync();
                            await RefreshAsync();
                        }
                        catch (Exception ex) { _win.ShowToast(ex.Message, true); }
                    };
                    btns.Children.Add(delBtn);

                    var info = new StackPanel();
                    var titleRow = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                    string capTip = (hasTools ? "Поддерживает инструменты Кода" : "Только чат/зрение (без tools)") + (isVis ? " · Видит изображения" : "");
                    var capIcon = new Border
                    {
                        Width = 22, Height = 22, CornerRadius = new CornerRadius(6), BorderThickness = new Thickness(1),
                        Margin = new Thickness(0, 0, 8, 0), ToolTip = capTip,
                        Child = UiKit.Icon(hasTools ? Icons.Code : Icons.Chat, 13, hasTools ? "AccentBrush" : "WarnBrush"),
                    };
                    capIcon.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                    capIcon.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                    titleRow.Children.Add(capIcon);
                    titleRow.Children.Add(new TextBlock { Text = mn, FontWeight = FontWeights.SemiBold, FontSize = 14, VerticalAlignment = VerticalAlignment.Center });
                    if (isVis)
                    {
                        var eyeBadge = new Border
                        {
                            Width = 22, Height = 22, CornerRadius = new CornerRadius(6), BorderThickness = new Thickness(1),
                            Margin = new Thickness(8, 0, 0, 0),
                            ToolTip = mn == curVision ? "Выбранная модель зрения (анализ изображений и скриншотов)" : "Поддерживает зрение (анализ изображений)",
                            Child = UiKit.Icon(Icons.Eye, 13, mn == curVision ? "AccentBrush" : "MutedBrush"),
                        };
                        eyeBadge.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                        eyeBadge.SetResourceReference(Border.BorderBrushProperty, mn == curVision ? "AccentBrush" : "LineBrush");
                        titleRow.Children.Add(eyeBadge);
                    }
                    if (mn == active)
                    {
                        var actDot = new TextBlock { Text = "  ● основная", FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
                        actDot.SetResourceReference(TextBlock.ForegroundProperty, "OkBrush");
                        titleRow.Children.Add(actDot);
                    }
                    if (mn == curVision)
                    {
                        var visTxt = new TextBlock { Text = "  · зрение", FontSize = 12, VerticalAlignment = VerticalAlignment.Center };
                        visTxt.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");
                        titleRow.Children.Add(visTxt);
                    }
                    info.Children.Add(titleRow);
                    info.Children.Add(UiKit.Muted($"{sizeGb:0.1} ГБ  ·  {fitTxt}  ·  контекст {recCtx}", 12));
                    dp.Children.Add(info);

                    sp.Children.Add(UiKit.Card(dp, new Thickness(14, 9, 14, 9), new Thickness(0, 0, 0, 6)));
                }
            }

            // Профили настроек
            var profSp = new StackPanel();
            profSp.Children.Add(UiKit.SectionTitle("Профили настроек модели"));
            var pRow = new DockPanel { Margin = new Thickness(0, 0, 0, 8) };
            var pName = UiKit.InputBox();
            var pSave = UiKit.ActionButton("Сохранить текущие в профиль", "primary");
            pSave.Margin = new Thickness(8, 0, 0, 0);
            pSave.Click += async (_, _) =>
            {
                string nm = string.IsNullOrWhiteSpace(pName.Text) ? "Профиль " + DateTime.Now.ToString("dd.MM HH:mm") : pName.Text.Trim();
                await _win.Api.PostAsync("/api/profiles", new { name = nm });
                _win.ShowToast("Профиль сохранён");
                await RefreshAsync();
            };
            DockPanel.SetDock(pSave, Dock.Right);
            pRow.Children.Add(pSave);
            pRow.Children.Add(pName);
            profSp.Children.Add(pRow);

            foreach (var pr in profiles.OfType<JsonObject>().Take(8))
            {
                int prid = pr["id"]?.GetValue<int>() ?? 0;
                var pd = pr["data"] as JsonObject;
                var pdp = new DockPanel { Margin = new Thickness(0, 3, 0, 3) };
                var pBtns = new StackPanel { Orientation = Orientation.Horizontal };
                DockPanel.SetDock(pBtns, Dock.Right);
                var appB = UiKit.SmallButton("Применить");
                appB.Click += async (_, _) => { await _win.Api.PostAsync($"/api/profiles/{prid}/apply"); _win.ShowToast("Профиль применён (прежние настройки сохранены)"); await _win.RefreshGlobalAsync(); await RefreshAsync(); };
                var delB = UiKit.SmallButton("×", "danger"); delB.Margin = new Thickness(4, 0, 0, 0);
                delB.Click += async (_, _) => { await _win.Api.DeleteAsync("/api/profiles/" + prid); await RefreshAsync(); };
                pBtns.Children.Add(appB); pBtns.Children.Add(delB);
                pdp.Children.Add(UiKit.Muted($"{pr["name"]?.GetValue<string>()}  ({pd?["model"]}, ctx {pd?["num_ctx"]})"));
                profSp.Children.Add(pdp);
            }
            sp.Children.Add(UiKit.Card(profSp));

            // Скачивание модели и сразу открытый каталог рекомендуемых моделей
            var pullSp = new StackPanel();
            pullSp.Children.Add(UiKit.SectionTitle("Скачать модель из библиотеки Ollama"));
            var pullDock = new DockPanel();
            var pullInp = UiKit.InputBox();
            var pullBtn = UiKit.ActionButton("Скачать", "primary");
            pullBtn.Margin = new Thickness(8, 0, 0, 0);
            _pullStatusText = UiKit.Muted("", 12.5);
            _pullStatusText.Margin = new Thickness(0, 6, 0, 0);
            pullBtn.Click += async (_, _) =>
            {
                if (string.IsNullOrWhiteSpace(pullInp.Text)) return;
                await _win.Api.PostAsync("/api/models/pull", new { name = pullInp.Text.Trim() });
                _pullStatusText.Text = "Загрузка началась: " + pullInp.Text.Trim();
            };
            DockPanel.SetDock(pullBtn, Dock.Right);
            pullDock.Children.Add(pullBtn);
            pullDock.Children.Add(pullInp);
            pullSp.Children.Add(pullDock);
            pullSp.Children.Add(_pullStatusText);
            sp.Children.Add(UiKit.Card(pullSp));

            sp.Children.Add(UiKit.SectionTitle($"Рекомендуемые модели под ваше железо ({catalog.Count})"));
            sp.Children.Add(UiKit.Muted("Оценка веса, примерная скорость на вашей видеокарте/ОЗУ и замеры качества с открытых лидербордов."));

            // Сайты, где можно проверить качество моделей для разных задач
            var sitesRow = new WrapPanel { Margin = new Thickness(0, 6, 0, 10) };
            foreach (var (sTitle, sUrl, sTip) in new[]
            {
                ("Aider Polyglot (Код) ↗", "https://aider.chat/docs/leaderboards/", "Рейтинг моделей по решению реальных задач редактирования кода"),
                ("BigCodeBench (Задачи) ↗", "https://bigcode-bench.github.io/", "Тест программирования с библиотеками и инструментами"),
                ("LMSYS Arena (Чат) ↗", "https://lmarena.ai/leaderboard", "Слепое сравнение моделей пользователями для диалогов и текстов"),
                ("LiveCodeBench ↗", "https://livecodebench.github.io/leaderboard.html", "Свежие алгоритмические задачи без утечек в обучение"),
                ("Ollama Library ↗", "https://ollama.com/library", "Официальный каталог весов, тегов и квантований Ollama"),
            })
            {
                var sb = UiKit.SmallButton(sTitle);
                sb.Margin = new Thickness(0, 0, 6, 6);
                sb.ToolTip = sTip;
                string urlCopy = sUrl;
                sb.Click += (_, _) => { try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(urlCopy) { UseShellExecute = true }); } catch { } };
                sitesRow.Children.Add(sb);
            }
            sp.Children.Add(sitesRow);

            var benchTextMap = new Dictionary<string, TextBlock>();
            var installedNames = new HashSet<string>(models.OfType<JsonObject>().Select(x => x["name"]?.GetValue<string>() ?? ""));
            var kindRu = new Dictionary<string, string> { ["code"] = "Только код и агенты", ["chat"] = "Чат и диалоги", ["vision"] = "Анализ изображений", ["embed"] = "Эмбеддинги для баз знаний" };
            int currentYear = DateTime.Now.Year;

            foreach (var c in catalog.OfType<JsonObject>())
            {
                string cn = c["name"]?.GetValue<string>() ?? "";
                string lvl = c["level"]?.GetValue<string>() ?? "split";
                string kind = c["kind"]?.GetValue<string>() ?? "chat";
                int year = c["year"]?.GetValue<int>() ?? 2025;
                int estTps = c["estTps"]?.GetValue<int>() ?? 0;
                double? localBench = c["bench"]?.GetValue<double?>();
                string note = c["note"]?.GetValue<string>() ?? "";
                bool isInst = installedNames.Contains(cn);
                bool isCurrentYear = year == currentYear;

                var cdp = new DockPanel();
                var actBtns = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                DockPanel.SetDock(actBtns, Dock.Right);

                var libBtn = UiKit.SmallButton("На сайте ↗");
                libBtn.Margin = new Thickness(0, 0, 6, 0);
                libBtn.ToolTip = "Открыть страницу модели на ollama.com";
                libBtn.Click += (_, _) =>
                {
                    try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://ollama.com/library/" + cn.Split(':')[0]) { UseShellExecute = true }); } catch { }
                };
                actBtns.Children.Add(libBtn);

                var actBtn = isInst
                    ? UiKit.SmallButton("Проверить", "primary")
                    : (lvl == "no" ? UiKit.SmallButton("Мало памяти", "default") : UiKit.SmallButton("Скачать", "primary"));
                if (!isInst && lvl == "no") actBtn.IsEnabled = false;
                actBtn.Click += async (_, _) =>
                {
                    if (isInst)
                    {
                        var cr = await _win.Api.PostAsync("/api/chats", new { title = "Проверка: " + cn, model = cn });
                        int cid = cr?["id"]?.GetValue<int>() ?? 0;
                        if (cid > 0)
                        {
                            await _win.Api.PostAsync($"/api/chats/{cid}/send", new { text = "Сделай одним HTML-файлом браузерную игру «пинг-понг»: две ракетки, мяч, счёт, управление с клавиатуры, перезапуск по пробелу. Без внешних библиотек." });
                            _win.Navigate("chat", cid);
                        }
                    }
                    else
                    {
                        await _win.Api.PostAsync("/api/models/pull", new { name = cn });
                        if (_pullStatusText != null) _pullStatusText.Text = "Загрузка началась: " + cn;
                        _win.ShowToast("Загрузка началась: " + cn);
                    }
                };
                actBtns.Children.Add(actBtn);
                cdp.Children.Add(actBtns);

                var cInfo = new StackPanel();
                var topLine = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };

                // Компактная иконка назначения с подсказкой при наведении
                string kIcon = kind == "code" ? Icons.Code : kind == "embed" ? Icons.Book : kind == "vision" ? Icons.Eye : Icons.Chat;
                var kindBox = new Border
                {
                    Width = 22, Height = 22, CornerRadius = new CornerRadius(6), BorderThickness = new Thickness(1),
                    Margin = new Thickness(0, 0, 8, 0),
                    ToolTip = kindRu.TryGetValue(kind, out var kr) ? kr : kind,
                    Child = UiKit.Icon(kIcon, 13, kind == "code" ? "AccentBrush" : "MutedBrush"),
                };
                kindBox.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
                kindBox.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
                topLine.Children.Add(kindBox);

                topLine.Children.Add(new TextBlock { Text = cn, FontWeight = FontWeights.SemiBold, FontSize = 14, VerticalAlignment = VerticalAlignment.Center });

                // Ровная SVG-иконка (круг с восклицательным знаком) + подпись "Новинка 2026" для моделей текущего года
                if (isCurrentYear)
                {
                    var yearRow = new StackPanel
                    {
                        Orientation = Orientation.Horizontal,
                        VerticalAlignment = VerticalAlignment.Center,
                        Margin = new Thickness(8, 0, 0, 0),
                        ToolTip = $"Модель выпущена в текущем {year} году",
                    };
                    var svgCanvas = new System.Windows.Controls.Canvas { Width = 16, Height = 16, Margin = new Thickness(0, 0, 4, 0), VerticalAlignment = VerticalAlignment.Center };
                    var circle = new System.Windows.Shapes.Ellipse { Width = 15, Height = 15, StrokeThickness = 1.5 };
                    System.Windows.Controls.Canvas.SetLeft(circle, 0.5);
                    System.Windows.Controls.Canvas.SetTop(circle, 0.5);
                    circle.SetResourceReference(System.Windows.Shapes.Shape.StrokeProperty, "AccentBrush");

                    var stem = new System.Windows.Shapes.Line
                    {
                        X1 = 8, Y1 = 4, X2 = 8, Y2 = 9.2,
                        StrokeThickness = 1.7,
                        StrokeStartLineCap = System.Windows.Media.PenLineCap.Round,
                        StrokeEndLineCap = System.Windows.Media.PenLineCap.Round,
                    };
                    stem.SetResourceReference(System.Windows.Shapes.Shape.StrokeProperty, "AccentBrush");

                    var dot = new System.Windows.Shapes.Ellipse { Width = 2, Height = 2 };
                    System.Windows.Controls.Canvas.SetLeft(dot, 7);
                    System.Windows.Controls.Canvas.SetTop(dot, 11.2);
                    dot.SetResourceReference(System.Windows.Shapes.Shape.FillProperty, "AccentBrush");

                    svgCanvas.Children.Add(circle);
                    svgCanvas.Children.Add(stem);
                    svgCanvas.Children.Add(dot);

                    var yrLbl = new TextBlock { Text = $"Новинка {year}", FontSize = 11.5, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
                    yrLbl.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");

                    yearRow.Children.Add(svgCanvas);
                    yearRow.Children.Add(yrLbl);
                    topLine.Children.Add(yearRow);
                }

                // Компактная строка метрик без овалов: вес, скорость, замер с сайта
                var metaParts = new List<string> { $"  ·  ≈ {c["sizeGb"]} ГБ" };
                if (estTps > 0) metaParts.Add($"≈ {estTps} ток/с");
                if (isInst) metaParts.Add("установлена");
                var metaTb = UiKit.Muted(string.Join("  ·  ", metaParts), 12.5);
                metaTb.VerticalAlignment = VerticalAlignment.Center;
                topLine.Children.Add(metaTb);

                if (localBench.HasValue)
                {
                    var bTb = new TextBlock { Text = $"  ·  Код: {localBench:0.0}%", FontSize = 12.5, VerticalAlignment = VerticalAlignment.Center };
                    bTb.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");
                    benchTextMap[cn] = bTb;
                    topLine.Children.Add(bTb);
                }
                else
                {
                    var bTb = UiKit.Muted("", 12.5);
                    bTb.VerticalAlignment = VerticalAlignment.Center;
                    benchTextMap[cn] = bTb;
                    topLine.Children.Add(bTb);
                }

                cInfo.Children.Add(topLine);
                cInfo.Children.Add(UiKit.Muted(note, 12));
                cdp.Children.Add(cInfo);

                sp.Children.Add(UiKit.Card(cdp, new Thickness(14, 9, 14, 9), new Thickness(0, 0, 0, 6)));
            }

            _ = Task.Run(async () =>
            {
                try
                {
                    var bench = await _win.Api.GetAsync("/api/bench") as JsonObject;
                    var bModels = bench?["models"] as JsonObject;
                    if (bModels == null) return;
                    await Dispatcher.InvokeAsync(() =>
                    {
                        foreach (var kv in benchTextMap)
                        {
                            if (bModels[kv.Key] is JsonObject entry && entry["avg"] != null)
                            {
                                double avg = entry["avg"]!.GetValue<double>();
                                kv.Value.Text = $"  ·  Код (сайт): {avg:0.0}%";
                                kv.Value.SetResourceReference(TextBlock.ForegroundProperty, "OkBrush");
                            }
                        }
                    });
                }
                catch { }
            });
        }

        private async Task BuildParamsSectionAsync(StackPanel sp)
        {
            await _win.RefreshGlobalAsync();
            string rawJson = _win.State?["settings"]?["model_params"]?.GetValue<string>() ?? "{}";
            JsonObject pObj;
            try { pObj = JsonNode.Parse(rawJson) as JsonObject ?? new JsonObject(); } catch { pObj = new JsonObject(); }

            var headCard = new StackPanel();
            headCard.Children.Add(UiKit.SectionTitle("Тонкие параметры генерации Ollama"));
            headCard.Children.Add(UiKit.Muted("Включайте только те параметры, которые хотите переопределить. Перед автоподбором по семейству модели текущие настройки автоматически сохраняются в профиль."));

            var autoRow = new WrapPanel { Margin = new Thickness(0, 10, 0, 0) };
            var autoBtn = UiKit.ActionButton("Подобрать под активную модель", "primary");
            autoBtn.Margin = new Thickness(0, 0, 8, 0);
            autoBtn.Click += async (_, _) =>
            {
                string m = _win.State?["settings"]?["model"]?.GetValue<string>() ?? "";
                await _win.Api.PostAsync("/api/profiles", new { name = "Перед автоподбором параметров " + DateTime.Now.ToString("dd.MM HH:mm") });
                string temp = "0.2";
                var next = new JsonObject();
                if (Regex.IsMatch(m, "qwen2\\.5-coder|deepseek-coder|codellama|devstral", RegexOptions.IgnoreCase))
                {
                    temp = "0.2";
                    next["top_p"] = new JsonObject { ["on"] = true, ["value"] = "0.9" };
                    next["top_k"] = new JsonObject { ["on"] = true, ["value"] = "40" };
                    next["repeat_penalty"] = new JsonObject { ["on"] = true, ["value"] = "1.05" };
                }
                else if (Regex.IsMatch(m, "qwen3|qwen4", RegexOptions.IgnoreCase))
                {
                    temp = "0.7";
                    next["top_p"] = new JsonObject { ["on"] = true, ["value"] = "0.8" };
                    next["top_k"] = new JsonObject { ["on"] = true, ["value"] = "20" };
                }
                else if (Regex.IsMatch(m, "gemma", RegexOptions.IgnoreCase))
                {
                    temp = "1.0";
                    next["top_p"] = new JsonObject { ["on"] = true, ["value"] = "0.95" };
                    next["top_k"] = new JsonObject { ["on"] = true, ["value"] = "64" };
                }
                else
                {
                    temp = "0.6";
                    next["top_p"] = new JsonObject { ["on"] = true, ["value"] = "0.9" };
                }
                await _win.Api.PutAsync("/api/settings", new { temperature = temp, model_params = next.ToJsonString() });
                _win.ShowToast($"Параметры подобраны для {m} (прежние сохранены в профиль)");
                await RefreshAsync();
            };

            var offAllBtn = UiKit.ActionButton("Выключить все 16 параметров");
            offAllBtn.Click += async (_, _) =>
            {
                await _win.Api.PutAsync("/api/settings", new { model_params = "{}" });
                _win.ShowToast("Дополнительные параметры выключены");
                await RefreshAsync();
            };
            autoRow.Children.Add(autoBtn);
            autoRow.Children.Add(offAllBtn);
            headCard.Children.Add(autoRow);
            sp.Children.Add(UiKit.Card(headCard));

            var editors = new List<(string Key, CheckBox On, TextBox Val)>();
            var listSp = new StackPanel();
            foreach (var (k, lbl, _, defVal, hint) in ExtraParams)
            {
                var cur = pObj[k] as JsonObject;
                bool isOn = cur?["on"]?.GetValue<bool>() ?? false;
                string val = cur?["value"]?.ToString() ?? defVal;

                var row = new DockPanel { Margin = new Thickness(0, 4, 0, 4) };
                var valBox = UiKit.InputBox(val);
                valBox.Width = 150;
                valBox.IsEnabled = isOn;
                DockPanel.SetDock(valBox, Dock.Right);

                var cb = new CheckBox { Content = lbl, IsChecked = isOn, FontWeight = FontWeights.SemiBold };
                cb.Checked += (_, _) => valBox.IsEnabled = true;
                cb.Unchecked += (_, _) => valBox.IsEnabled = false;
                row.Children.Add(valBox);
                row.Children.Add(cb);

                listSp.Children.Add(row);
                listSp.Children.Add(UiKit.Muted(hint, 11.5));
                listSp.Children.Add(new Border { Height = 6 });
                editors.Add((k, cb, valBox));
            }
            var saveBtn = UiKit.ActionButton("Сохранить параметры", "primary");
            saveBtn.HorizontalAlignment = HorizontalAlignment.Left;
            saveBtn.Margin = new Thickness(0, 8, 0, 0);
            saveBtn.Click += async (_, _) =>
            {
                var res = new JsonObject();
                foreach (var (k, cb, tb) in editors)
                    res[k] = new JsonObject { ["on"] = cb.IsChecked == true, ["value"] = tb.Text.Trim() };
                await _win.Api.PutAsync("/api/settings", new { model_params = res.ToJsonString() });
                await _win.RefreshGlobalAsync();
                _win.ShowToast("Параметры модели сохранены");
            };
            listSp.Children.Add(saveBtn);
            sp.Children.Add(UiKit.Card(listSp));
        }

        private async Task BuildUsageSectionAsync(StackPanel sp)
        {
            var u = await _win.Api.GetAsync("/api/usage") as JsonObject;
            var t = u?["total"] as JsonObject;
            sp.Children.Add(UiKit.Card(UiKit.SelectableText(
                $"Всего вызовов: {t?["calls"] ?? 0}\n" +
                $"Входных токенов: {t?["in_tok"] ?? 0}   ·   Выходных токенов: {t?["out_tok"] ?? 0}\n" +
                $"Средняя скорость генерации: {(t?["tps"]?.GetValue<double>() ?? 0):0.1} ток/с   ·   До первого токена (TTFT): {(t?["ttft"]?.GetValue<double>() ?? 0):0} мс")));

            sp.Children.Add(UiKit.SectionTitle("По моделям"));
            foreach (var m in (u?["byModel"] as JsonArray ?? new JsonArray()).OfType<JsonObject>())
            {
                sp.Children.Add(UiKit.Card(UiKit.SelectableText(
                    $"{m["model"]?.GetValue<string>()}  —  вызовов: {m["calls"]}, вход: {m["in_tok"]}, выход: {m["out_tok"]}, скорость: {(m["tps"]?.GetValue<double>() ?? 0):0.1} ток/с"),
                    new Thickness(12, 8, 12, 8), new Thickness(0, 0, 0, 6)));
            }
        }

        private async Task BuildLogsSectionAsync(StackPanel sp)
        {
            var logs = await _win.Api.GetAsync("/api/logs") as JsonArray ?? new JsonArray();
            if (logs.Count == 0) { sp.Children.Add(UiKit.Card(UiKit.Muted("Системный журнал пуст."))); return; }
            var lines = logs.OfType<JsonObject>().Take(120).Select(x =>
            {
                long ts = x["ts"]?.GetValue<long>() ?? 0;
                string dt = ts > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(ts).LocalDateTime.ToString("dd.MM HH:mm:ss") : "";
                return $"[{dt}] [{x["level"]?.GetValue<string>()}] {x["text"]?.GetValue<string>()}";
            });
            sp.Children.Add(UiKit.Card(UiKit.SelectableText(string.Join("\n", lines), mono: true)));
        }
    }
}
