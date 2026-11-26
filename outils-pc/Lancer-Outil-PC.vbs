' Lance Outil Memoire, Reseau & Systeme sans fenetre de console noire.
' Double-clic sur ce fichier.
Option Explicit

Dim shell, fso, here, scriptPath, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = fso.BuildPath(here, "OutilMemoireReseau.ps1")

If Not fso.FileExists(scriptPath) Then
    MsgBox "OutilMemoireReseau.ps1 est introuvable a cote de ce lanceur." & vbCrLf & _
           "Verifiez que les deux fichiers sont dans le meme dossier.", 16, "Outil Memoire, Reseau & Systeme"
    WScript.Quit 1
End If

' -STA : requis par Windows Forms. -WindowStyle Hidden : pas de console.
command = "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptPath & """"
shell.Run command, 0, False
