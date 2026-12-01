# 安装与配置

## 环境要求

| 项 | 要求 |
|---|---|
| 系统 | Windows 10 / 11，x64 |
| 磁盘 | 约 400 MB（解压后） |
| 网络 | 能直连 `graph.facebook.com`；用代理时需让 Electron 走系统代理 |
| Facebook | 广告账户已开通 `ads_management`、`pages_manage_ads`、`pages_read_engagement` 权限 |

不需要装 Node、不需要装 .NET、不需要管理员权限。

---

## 安装

### 免安装版

1. 下载 `qiliang-master-6.66-win-x64.zip`（约 130 MB）
2. 解压到任意目录，例如 `D:\qiliang-master-6.66\`
3. 双击 `起量大师.exe`

exe 名字、产品名、任务栏图标、配置目录都已经是「起量大师 / qiliang-master」。从 1.5.6 升上来的用户，旧配置目录 `chuangliang-assistant` 不会自动迁移，需要重新添加一次账户（见下）。

### 从源码重建

应用代码在 `resources/app/`，是构建产物（`out/`）。要改逻辑：

```powershell
# 1. 装依赖
cd resources\app
npm install --no-audit --no-fund

# 2. 改 out/ 下的文件（无 src，改动直接落产物）
#    renderer 是打包后的单文件 bundle
#    main / preload 是可读的 CommonJS

# 3. 语法校验
node --check out\main\index.js
node --check out\preload\index.js
node --check out\renderer\assets\index-W9QHP0yw.js

# 4. 重启主程序
```

---

## 首次配置

### 1. 添加 Facebook 账户

程序没有账号登录这一步，启动就能直接用。第一次用需要在「创建」页右上角的账户下拉里添加一个 Facebook 账户：把带 `ads_management` 权限的 access token 粘进去。

账户存在本机 `%APPDATA%\qiliang-master\cl-accounts.json`，可以并存多个账号，之后启动自动带出来。

### 2. 选 Facebook 账户

「创建」页顶部选一个已授权的 Facebook 账户，然后填**广告账户编号**（纯数字，不要带 `act_` 前缀；带了会报 `act_act_xxx does not exist`）。

账户编号在哪找：Ads Manager 左上角账户下拉 → 账户设置 → 账户编号。

### 3. 主页编号

填要投放的主页数字 id。获取方式：

```
GET /me/accounts?fields=id,name,access_token,tasks
```

返回里挑 `tasks` 含 `ADVERTISE` 的那个主页。**注意要用主页自己的 token 读该主页的帖子**，用个人 token 读别人主页的帖子会报 `2069032 用户访问口令不受支持`。

---

## 网络与代理

程序内所有 Graph 请求都从主进程直发 `https://graph.facebook.com`。

- 系统级代理（Windows 设置 → 代理）会被 Electron 自动继承
- 用 Clash / v2ray 之类的 TUN 模式更稳，避免 Electron 不认 PAC
- 国内直连大概率超时，此时表现是「创建卡住不动」或 `timeout` 报错

---

## 数据存放

| 内容 | 路径 |
|---|---|
| FB 账户与 token | `%APPDATA%\qiliang-master\cl-accounts.json` |
| 其它配置 | `%APPDATA%\qiliang-master\config.json` |
| 任务记录 | `%APPDATA%\qiliang-master\tasks.json` |
| 应用设置（含主题） | `%APPDATA%\qiliang-master\app.json` |
| 日志 | `%APPDATA%\qiliang-master\logs\` |

卸载或迁移时把这几个 json 拷走，重装后放回同路径即可。

---

## 升级

覆盖 `resources/app/out/` 目录即可，`%APPDATA%` 里的配置不动。

因为 6.66 改的是应用代码而不是 Electron 本体，升级不需要重下 200 MB 的运行时：

1. 关掉程序
2. 用新版的 `resources/app/out/` 整个替换旧目录下的同名目录
3. 重新启动

如果新版还改了 `resources/app/node_modules/` 或 `package.json`，那就把整个 `resources/app/` 换掉。

---

## 常见报错

| 报错 | 原因 |
|---|---|
| `act_act_xxx does not exist` | 广告账户编号带了 `act_` 前缀，去掉 |
| `该目标不可见` | 广告账户被停用（Ads Manager 里账户状态不是「可用」） |
| `广告创意处理失败：...` | Meta 原始错误原文附在后面，按原文处理；常见是主页没权限或素材格式不对 |
| `未能接上同一条系列，剩下的广告组会各自新建系列` | 系列 id 认领超时。广告照建，只是分散到几条系列里，按系列名在后台合并即可 |
| 一直转圈没有进度 | 网络到 `graph.facebook.com` 不通，查代理 |
