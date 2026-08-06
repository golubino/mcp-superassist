# Обновление существующего GitHub-репозитория с 0.6.1 до 0.6.5

Лучший вариант — сохранить историю существующего репозитория, но сделать новой рабочей папкой каталог 0.6.5.

Откройте PowerShell и поправьте только два пути, если ваши папки называются иначе:

```powershell
$OldRepo = "C:\1c\git\MCP-SuperAssistant-fixed-0.6.1"
$NewRepo = "C:\1c\git\MCP-SuperAssistant-fixed-0.6.5"

$Remote = git -C $OldRepo remote get-url origin
$Branch = git -C $OldRepo branch --show-current
if ([string]::IsNullOrWhiteSpace($Branch)) { $Branch = "main" }

Set-Location $NewRepo
Remove-Item -Recurse -Force .git -ErrorAction SilentlyContinue

git init
git remote add origin $Remote
git fetch origin $Branch
git reset --mixed "origin/$Branch"
git add -A
git commit -m "Update MCP SuperAssistant Fixed to 0.6.5"
git branch -M $Branch
git push -u origin $Branch

git remote -v
git log --oneline -5
```

Что делает этот способ:

- берёт адрес `origin` и имя ветки из старой папки 0.6.1;
- подключает новую папку 0.6.5 к тому же GitHub-репозиторию;
- привязывает её к существующей истории без копирования старого `.git` вручную;
- создаёт обычный новый коммит поверх 0.6.1;
- не использует `--force` и не переписывает историю.

После успешного push старую папку 0.6.1 можно удалить или оставить как резервную копию. Перед удалением убедитесь, что `git status` в новой папке чистый и изменения видны на GitHub.
