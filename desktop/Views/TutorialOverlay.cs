using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using LocalAIDev.Core;

namespace LocalAIDev.Views
{
    public static class TutorialOverlay
    {
        private sealed record StepInfo(string Icon, string Badge, string Title, string Summary, string[] Bullets, string? ActionRoute = null, string? ActionLabel = null);

        private static readonly StepInfo[] Steps =
        {
            new(
                Icons.Spark,
                "Шаг 1 из 5 · Знакомство",
                "Добро пожаловать в Local AI Dev",
                "Это полностью локальная и бесплатная среда для работы с моделями Ollama на вашем компьютере.",
                new[]
                {
                    "Все чаты, проекты и файлы хранятся только у вас на диске (без облака и подписок).",
                    "Экономия видеопамяти: при запуске модель выключена, она загружается только на время задачи и сразу выгружается после завершения.",
                    "Можно общаться в Чате или поручать агенту создавать полноценные сайты и приложения в режиме Код."
                }),
            new(
                Icons.Chat,
                "Шаг 2 из 5 · Два режима",
                "Переключайтесь между «Чат» и «Код»",
                "Вверху боковой панели находится переключатель режимов — выберите нужный под задачу.",
                new[]
                {
                    "Чат: обычная переписка с моделью, загрузка картинок и документов. Файлы проектов не затрагиваются.",
                    "Временный чат (иконка часов вверху чата): диалог не сохраняется в истории и не попадает в список.",
                    "Код: автономный агент сам создаёт проекты (веб, Node.js, C#, Python), правит файлы и делает git-контрольные точки."
                }),
            new(
                Icons.Cpu,
                "Шаг 3 из 5 · Модели и зрение",
                "Выбор моделей под ваше железо",
                "Откройте «Модели и параметры» внизу панели, чтобы управлять моделями Ollama.",
                new[]
                {
                    "Приложение оценивает объём видеопамяти и подсказывает оптимальный размер контекста.",
                    "Модели текущего года отмечены специальным значком новизны, рядом есть ссылки на рейтинги и тесты.",
                    "Если у кодовой модели нет зрения, укажите отдельную vision-модель — при анализе фото или скриншота (inspect_visual) они автоматически сменят друг друга в VRAM."
                },
                "models", "Открыть «Модели и параметры»"),
            new(
                Icons.Book,
                "Шаг 4 из 5 · Навыки и базы знаний",
                "Усиливайте модель своими правилами",
                "В обоих режимах доступны навыки и локальные базы знаний (RAG).",
                new[]
                {
                    "Навыки: готовые инструкции, шаблоны и поиск навыков на GitHub во встроенном мини-окне.",
                    "Для каждого навыка видно, где он применяется: только Чат, только Код или оба режима.",
                    "Базы знаний: вставьте текст, выберите файлы или целую папку (быстрая БЗ) — модель найдёт нужные фрагменты по смыслу."
                },
                "skills", "Открыть «Навыки»"),
            new(
                Icons.Settings,
                "Шаг 5 из 5 · Доступ с телефона",
                "Локальная сеть (LAN) и внешний доступ",
                "Управляйте чатами и кодовыми задачами со смартфона.",
                new[]
                {
                    "В разделе «Настройки и LAN» включите мобильный доступ — появится QR-код и 6-значный PIN-код.",
                    "В пределах домашнего Wi-Fi подключение работает напрямую без интернета и туннелей.",
                    "При необходимости доступа вне дома там же можно включить туннель Cloudflare."
                },
                "settings", "Открыть «Настройки и LAN»"),
        };

        public static void Show(MainWindow owner, UiPrefs prefs)
        {
            int idx = 0;

            var root = new StackPanel { Width = 640 };

            // Заголовок и кнопка закрытия
            var header = new DockPanel { Margin = new Thickness(0, 0, 0, 12) };
            var closeBtn = UiKit.SmallButton("✕");
            closeBtn.ToolTip = "Закрыть";
            DockPanel.SetDock(closeBtn, Dock.Right);
            header.Children.Add(closeBtn);

            var badgeTb = new TextBlock { FontSize = 12, FontWeight = FontWeights.SemiBold };
            badgeTb.SetResourceReference(TextBlock.ForegroundProperty, "AccentBrush");
            header.Children.Add(badgeTb);
            root.Children.Add(header);

            // Карточка шага
            var bodyCard = new Border
            {
                CornerRadius = new CornerRadius(12),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(18, 16, 18, 16),
                MinHeight = 250,
            };
            bodyCard.SetResourceReference(Border.BackgroundProperty, "PanelBrush");
            bodyCard.SetResourceReference(Border.BorderBrushProperty, "LineBrush");

            var cardStack = new StackPanel();
            var titleRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 10) };
            var iconHost = new Border
            {
                Width = 34, Height = 34, CornerRadius = new CornerRadius(9),
                BorderThickness = new Thickness(1), Margin = new Thickness(0, 0, 12, 0),
                VerticalAlignment = VerticalAlignment.Center,
            };
            iconHost.SetResourceReference(Border.BackgroundProperty, "Panel2Brush");
            iconHost.SetResourceReference(Border.BorderBrushProperty, "LineBrush");
            var titleTb = new TextBlock { FontSize = 18, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center, TextWrapping = TextWrapping.Wrap };
            titleTb.SetResourceReference(TextBlock.ForegroundProperty, "TextBrush");
            titleRow.Children.Add(iconHost);
            titleRow.Children.Add(titleTb);
            cardStack.Children.Add(titleRow);

            var summaryTb = new TextBlock { FontSize = 13.5, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12) };
            summaryTb.SetResourceReference(TextBlock.ForegroundProperty, "MutedBrush");
            cardStack.Children.Add(summaryTb);

            var bulletsPanel = new StackPanel();
            cardStack.Children.Add(bulletsPanel);

            var actionHost = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 12, 0, 0) };
            cardStack.Children.Add(actionHost);

            bodyCard.Child = cardStack;
            root.Children.Add(bodyCard);

            // Индикатор прогресса (точки)
            var dotsPanel = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 14, 0, 14) };
            root.Children.Add(dotsPanel);

            // Нижняя панель кнопок
            var footer = new DockPanel();
            var skipBtn = UiKit.SmallButton("Пропустить обучение");
            DockPanel.SetDock(skipBtn, Dock.Left);
            footer.Children.Add(skipBtn);

            var navRight = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            var prevBtn = UiKit.SmallButton("Назад");
            prevBtn.Margin = new Thickness(0, 0, 8, 0);
            var nextBtn = UiKit.SmallButton("Далее", "primary");
            navRight.Children.Add(prevBtn);
            navRight.Children.Add(nextBtn);
            footer.Children.Add(navRight);
            root.Children.Add(footer);

            void Finish()
            {
                prefs.TutorialSeen = true;
                ThemeManager.SavePrefs(prefs);
                owner.CloseModalOverlay();
            }

            void Render()
            {
                var st = Steps[idx];
                badgeTb.Text = st.Badge;
                iconHost.Child = UiKit.Icon(st.Icon, 18, "AccentBrush");
                titleTb.Text = st.Title;
                summaryTb.Text = st.Summary;

                bulletsPanel.Children.Clear();
                foreach (var b in st.Bullets)
                {
                    var row = new Grid { Margin = new Thickness(0, 0, 0, 8) };
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(16) });
                    row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

                    var dot = new Ellipse { Width = 6, Height = 6, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 6, 0, 0) };
                    dot.SetResourceReference(Shape.FillProperty, "AccentBrush");
                    Grid.SetColumn(dot, 0);
                    row.Children.Add(dot);

                    var tb = new TextBlock { Text = b, TextWrapping = TextWrapping.Wrap, FontSize = 13, LineHeight = 19 };
                    tb.SetResourceReference(TextBlock.ForegroundProperty, "TextBrush");
                    Grid.SetColumn(tb, 1);
                    row.Children.Add(tb);

                    bulletsPanel.Children.Add(row);
                }

                actionHost.Children.Clear();
                if (!string.IsNullOrEmpty(st.ActionRoute) && !string.IsNullOrEmpty(st.ActionLabel))
                {
                    var goBtn = UiKit.SmallButton(st.ActionLabel);
                    goBtn.Click += (_, _) =>
                    {
                        Finish();
                        owner.Navigate(st.ActionRoute);
                    };
                    actionHost.Children.Add(goBtn);
                }

                dotsPanel.Children.Clear();
                for (int i = 0; i < Steps.Length; i++)
                {
                    int target = i;
                    var pill = new Border
                    {
                        Width = i == idx ? 22 : 8,
                        Height = 8,
                        CornerRadius = new CornerRadius(4),
                        Margin = new Thickness(3, 0, 3, 0),
                        Cursor = Cursors.Hand,
                    };
                    pill.SetResourceReference(Border.BackgroundProperty, i == idx ? "AccentBrush" : "LineBrush");
                    pill.MouseLeftButtonDown += (_, _) => { idx = target; Render(); };
                    dotsPanel.Children.Add(pill);
                }

                prevBtn.Visibility = idx > 0 ? Visibility.Visible : Visibility.Collapsed;
                nextBtn.Content = idx == Steps.Length - 1 ? "Начать работу" : "Далее";
            }

            closeBtn.Click += (_, _) => Finish();
            skipBtn.Click += (_, _) => Finish();
            prevBtn.Click += (_, _) => { if (idx > 0) { idx--; Render(); } };
            nextBtn.Click += (_, _) =>
            {
                if (idx < Steps.Length - 1) { idx++; Render(); }
                else Finish();
            };

            Render();
            owner.ShowModalOverlay(root);
        }
    }
}
