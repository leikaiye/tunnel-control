# GitHub 自动部署说明（以后不用再手动上传 ZIP）

## 一、先说清楚三者关系

| 东西 | 放在哪 | 作用 |
| --- | --- | --- |
| 网站代码（html/js/css） | GitHub 仓库 → GitHub Pages 自动发布 | 打开网址看到页面 |
| 业务数据 | Supabase 数据库 `tunnel_reports` | 所有人共享同一份数据 |
| （可选备用） | 腾讯云 CloudBase `chaoqianwa/` | 国内访问备用网址 |

网站是纯静态页面，直接连 Supabase；所以前端放 GitHub Pages、CloudBase 哪个都行，**两个网址看到的是同一份云端数据**。

## 二、第一次上线（只做一次）

1. 注册/登录 GitHub，右上角 **New repository** 新建仓库（如 `tunnel-control`），选 **Public**，不要勾选任何初始化文件。
2. 在项目目录打开终端（PyCharm 底部 Terminal 或 PowerShell），依次执行：

```bash
cd C:\Users\ABC\WorkBuddy\2026-12-11-11-24-40
git remote add origin https://github.com/<你的GitHub用户名>/<仓库名>.git
git push -u origin main
```

第一次 push 会弹出 GitHub 登录窗口，授权后电脑会记住凭据，以后不用再登。

3. 打开仓库页面 → **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**。
4. 打开仓库 **Actions** 页，看到 `Deploy to GitHub Pages` 跑完变绿（约 1 分钟），地址为：

```
https://<你的GitHub用户名>.github.io/<仓库名>/
```

## 三、以后改代码怎么上线

改完工作区文件并提交推送即可，约 1 分钟自动生效：

```bash
cd C:\Users\ABC\WorkBuddy\2026-12-11-11-24-40
git add -A && git commit -m "说明改了什么" && git push
```

工作流只发布 `index.html app.js charts.js export.js fill.js merge.js processor.js seed-data.js store.js styles.css supabase-config.js vendor/`，其他测试脚本不会上线。

## 四、关于安全

- 仓库里只有 `sb_publishable_...`（公开可写前端用的公开 key，本来就暴露在网页源码里，数据权限由 Supabase RLS 策略控制）。
- 后端 `sb_secret_...` 密钥没有、也不要写进任何文件。
- 仓库是公开的，别人能看到代码但改不了你的 Supabase 数据（删除还有 RLS + 24 小时限制）。

## 五、如果国内打开 GitHub Pages 不稳定（备选）

保留 CloudBase 网址，用 GitHub Actions 自动传到 CloudBase：在仓库 **Settings → Secrets and variables → Actions** 新增 `TCB_SECRET_ID`、`TCB_SECRET_KEY`、`TCB_ENV_ID`，再加一个工作流：

```yaml
name: Deploy to CloudBase
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Assemble site files
        run: |
          mkdir -p _site/vendor
          cp index.html app.js charts.js export.js fill.js merge.js processor.js seed-data.js store.js styles.css supabase-config.js _site/
          cp vendor/chart.umd.min.js vendor/xlsx-js-style.js _site/vendor/
      - run: npm install -g @cloudbase/cli
      - run: tcb login --apiKeyId ${{ secrets.TCB_SECRET_ID }} --apiKey ${{ secrets.TCB_SECRET_KEY }}
      - run: tcb hosting deploy ./_site /chaoqianwa -e ${{ secrets.TCB_ENV_ID }}
```
