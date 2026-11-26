using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

namespace OutilMemoireReseau
{
    /// <summary>
    /// Extrait OutilMemoireReseau.ps1 (ressource embarquée) vers un dossier stable,
    /// puis le lance avec Windows PowerShell en mode STA (requis par WinForms).
    /// Les arguments reçus sont transmis tels quels (-SelfTest, -SetDns ...).
    /// </summary>
    internal static class Launcher
    {
        private const string ResourceName = "OutilMemoireReseau.ps1";
        private const string ScriptFileName = "OutilMemoireReseau.ps1";

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                string targetDirectory = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "OutilMemoireReseau");

                Directory.CreateDirectory(targetDirectory);
                string scriptPath = Path.Combine(targetDirectory, ScriptFileName);

                if (!ExtractScript(scriptPath))
                {
                    ShowError("Le script embarqué est introuvable dans l'exécutable.\nRecompilez le lanceur avec la ressource incluse.");
                    return 1;
                }

                string arguments = "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + scriptPath + "\"";
                if (args != null && args.Length > 0)
                {
                    arguments += " " + string.Join(" ", args.Select(Quote));
                }

                var startInfo = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = arguments,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WorkingDirectory = targetDirectory
                };

                Process.Start(startInfo);
                return 0;
            }
            catch (Exception ex)
            {
                ShowError("Impossible de démarrer l'outil :\n" + ex.Message);
                return 1;
            }
        }

        private static bool ExtractScript(string targetPath)
        {
            Assembly assembly = Assembly.GetExecutingAssembly();
            using (Stream stream = assembly.GetManifestResourceStream(ResourceName))
            {
                if (stream == null) return false;

                byte[] buffer = new byte[stream.Length];
                int read = 0;
                while (read < buffer.Length)
                {
                    int chunk = stream.Read(buffer, read, buffer.Length - read);
                    if (chunk <= 0) break;
                    read += chunk;
                }

                File.WriteAllBytes(targetPath, buffer);
                return true;
            }
        }

        private static string Quote(string value)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOf(' ') < 0 && value.IndexOf('"') < 0) return value;
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static void ShowError(string message)
        {
            try
            {
                MessageBox.Show(message, "Outil Mémoire, Réseau & Système",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch
            {
                // Pas d'interface disponible : on n'ajoute pas d'échec en cascade.
            }
        }
    }
}
