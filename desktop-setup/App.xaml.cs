using System;
using System.Linq;
using System.Windows;

namespace LocalAIDevSetup
{
    public partial class App : Application
    {
        protected override void OnStartup(StartupEventArgs e)
        {
            base.OnStartup(e);
            if (e.Args.Contains("--self-test"))
            {
                var w = new SetupWindow();
                w.Close();
                Shutdown(0);
                return;
            }
            var win = new SetupWindow();
            MainWindow = win;
            win.Show();
        }
    }
}
