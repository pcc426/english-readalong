# 部署手册（票 07，V0.2 更新）

目标：应用部署到家庭 VPS，iPad 通过 `https://<域名>` 访问练习。
硬约束：**iPad 麦克风要求 HTTPS**，所以必须有域名 + TLS 证书（本方案用 Caddy 自动签发 Let's Encrypt）。
访问控制：V0.2 起为**登录鉴权为主 + 登录限速**（ADR-0003，取代 V0.1 的"不做登录、只靠防火墙 IP 白名单"）。
域名备案与防火墙/IP 白名单的最终调整是部署阶段待办，见「九、部署待办」。

## 一、一次性服务器准备（Ubuntu/Debian；CentOS 把 apt 换成 yum/dnf）

前置依赖：Node 22、ffmpeg（含 ffprobe，上传时长校验与可选抽音轨用）、pm2、Caddy。

```bash
ssh <user@你的VPS>
apt update && apt install -y curl git ffmpeg    # ffmpeg 包自带 ffprobe，无需单独装
# Node 22（NodeSource；已有可跳过）
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
node -v   # 应 ≥ 22
# pm2 进程守护
npm i -g pm2
# Caddy（自动 HTTPS）
apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy
```

## 二、域名

1. 域名的 **A 记录** 指向 VPS 公网 IP（`ping <域名>` 确认解析生效）；www 子域同样配 A 记录，Caddy 会对 www 自动签证书并 301 跳主域。
2. 服务器 80/443 端口对外可达（云厂商安全组放行；ACME 签发校验要走 80）。
3. 国内 VPS 对外提供 Web 服务需完成域名 ICP 备案；本站备案已通过（2026-11），备案号页脚展示见 V0.4.3 阶段二。

## 三、防火墙（辅助防线；V0.2 主访问控制是登录）

ADR-0003 落地后，IP 白名单不再是主访问控制（要开放给异地受邀家庭）；
防火墙仍建议收紧到只放行可信来源，作为登录限速之外的第二道闸：

```bash
# 先查家里宽带的公网 IP（在家里网络下执行，不是在 VPS 上）：
curl ip.sb
# VPS 上：
ufw allow OpenSSH
ufw allow from <家庭公网IP> to any port 443 proto tcp
ufw allow from <家庭公网IP> to any port 80 proto tcp   # Caddy 签发证书需要可达
ufw enable && ufw status
```

注意：家庭宽带是动态 IP，变了就重跑上面两条 `ufw allow from`（先 `ufw status numbered` 删旧条目）。
若要异地家庭访问，需放行其出口 IP 或暂时全放行 80/443——放行策略与备案一并调整（见「九、部署待办」）。
若 VPS 厂商有安全组，同样只放行 SSH + 可信 IP 的 80/443。

## 四、Caddy（HTTPS 与反向代理）

正式形态（V0.4.3，2026-11-24 起）：站点地址放在独立的 `/etc/caddy/domain.env`
（只含 `READALONG_SITE_ADDRESS` 一个变量，Caddy 进程看不到应用 `.env` 里的讯飞
密钥），经 systemd drop-in 的 `EnvironmentFile` 加载。`deploy/Caddyfile` 同时
配置 www 301 跳主域，两个站点的证书都由 Caddy 自动向 Let's Encrypt 申请并续期
（有效期 90 天，到期前自动续，无需手动管理）。

1. 在 VPS 上准备环境文件与 drop-in（一次性）：

   ```bash
   echo 'READALONG_SITE_ADDRESS=https://readaloud.com.cn' | sudo tee /etc/caddy/domain.env
   sudo chown root:caddy /etc/caddy/domain.env && sudo chmod 640 /etc/caddy/domain.env
   sudo mkdir -p /etc/systemd/system/caddy.service.d
   sudo tee /etc/systemd/system/caddy.service.d/readalong.conf >/dev/null <<'EOF'
   [Service]
   EnvironmentFile=/etc/caddy/domain.env
   EOF
   sudo systemctl daemon-reload
   ```

2. 安装 Caddyfile（本地执行；或在服务器仓库 `git show origin/main:deploy/Caddyfile`
   输出到 `/etc/caddy/Caddyfile`）：

   ```bash
   scp deploy/Caddyfile <user@VPS>:/etc/caddy/Caddyfile
   ```

3. 校验并启动：

   ```bash
   # shell 里 caddy validate 不读 EnvironmentFile，需手动带上变量
   ssh <user@VPS> "READALONG_SITE_ADDRESS=https://readaloud.com.cn caddy validate --config /etc/caddy/Caddyfile"
   ssh <user@VPS> "sudo systemctl restart caddy && sudo systemctl status caddy"
   ```

   `systemctl restart` 才会重新加载 `EnvironmentFile`；只 `reload` 不会。
   之后修改站点地址，改 `domain.env` 后也要再 `restart` 一次。

### 备案前的 IP + 自签调试（已废弃，仅留档）

没有域名时可用 `deploy/Caddyfile.ip-tls` + 公网 IP:8443 自签证书调试：
`domain.env` 需同时放 `READALONG_SITE_ADDRESS=https://<公网IP>:8443` 与
`READALONG_DEFAULT_SNI=<公网IP>`，iPad/浏览器会提示证书不受信任。
正式域名上线后 8443 入口已关闭，应在云厂商安全组删除对应规则。

## 五、凭据环境变量（.env）

本地复制 `.env.example` 为 `.env` 并填写（`.env` 不进 git，deploy.sh 单独传）。
**生产环境必须配齐讯飞两套凭据**，缺失行为：

- 缺 **LFASR** 三件套 → 转写服务工厂抛中文启动错误（票 13 守卫），上传的草稿
  显示「转写失败：生产环境未配置讯飞转写凭据……」并指向 `.env`；不会静默产出假转写。
- 缺 **XFYUN** 三件套 → 练习评分直接报错（一直如此，无假实现回退）。

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `XFYUN_APPID` / `XFYUN_API_KEY` / `XFYUN_API_SECRET` | 是 | 讯飞开放平台「语音评测（流式版）」凭据；控制台创建应用后获得（个人实名认证免费 500 次/天） |
| `LFASR_APP_ID` / `LFASR_API_KEY` / `LFASR_API_SECRET` | 生产必填 | 讯飞开放平台「录音文件转写」凭据；同一平台、**另一项服务**，需在控制台「语音转写」页单独开通（ADR-0004），与评测凭据不混用。新用户礼包最多 50 小时免费/年 |
| `LFASR_MODE` | 可选 | `llm`（默认，录音文件转写大模型，只收音频、自动抽轨）或 `standard`（标准版，可直接传视频）。两个版本是不同接口、不同密钥归属，按你开通的那个填 |
| `LFASR_EXTRACT_AUDIO` | 可选 | `=1` 时先用 ffmpeg 抽 16kHz 单声道音轨再提交；LFASR 拒收视频文件时打开（`scripts/smoke-lfasr.ts` 可先实测） |
| `LFASR_PAUSE_MS` | 可选 | 无句末标点时按停顿切句的阈值（毫秒），默认 `700`。调小切得更碎、调大合得更多；改完 pm2 restart 生效 |
| `STREAK_REWARD_PERCENT` | 可选 | 连续打卡连击奖励比例（百分比，默认 `30`，可填 0–100 小数）。连续打卡达到 5 的倍数时按最近 5 天打卡星的该比例发奖；改完 `pm2 reload english-readalong` 生效 |
| `DB_PATH` | 可选 | SQLite 库路径，默认 `data/readalong.db` |
| `CONTENT_DIR` | 可选 | 随代码标准内容包目录，默认 `content/units`；本仓库已无随代码内容，目录缺失视为空 |
| `CONTENT_DATA_DIR` | 可选 | 运行时内容目录（自定义包与运行时标准包），默认 `data/content` |
| `UPLOADS_DIR` | 可选 | 上传视频运行时目录，默认 `data/uploads` |
| `SHIPPED_MEDIA_DIR` | 可选 | 随代码标准内容视频目录，默认 `content/media`；本仓库已无随代码内容 |
| `READALONG_SITE_ADDRESS` | 部署 Caddy 时必填 | Caddy 站点对外地址，Caddy 实际从 `/etc/caddy/domain.env` 读取（见第四节），如 `https://readaloud.com.cn`；应用 `.env` 中的同名变量仅作站点记录，应用代码不读取，`deploy.sh` 仍会随 `.env` 同步。IP 调试留档用法填 `https://<公网IP>:8443` |
| `READALONG_DEFAULT_SNI` | 仅 IP 调试留档 | 公网 IP，配合 `deploy/Caddyfile.ip-tls` 的自签证书使用；正式域名形态不需要 |
| `READALONG_ICP_NUMBER` | 否 | ICP 备案号原文（如 `沪ICP备2026061963号-1`）。配置后全站页脚展示并链接工信部备案系统 `beian.miit.gov.cn`；留空不渲染页脚。Next.js 服务端读取，改值后 `pm2 reload english-readalong` 生效。公安联网备案号待申请通过后补挂 |

获取方式：[xfyun.cn 控制台](https://www.xfyun.cn/) → 对应服务页 → 服务管理里取 APPID / APIKey / APISecret。

会话说明：会话存 SQLite（随机 opaque id，HttpOnly + Secure cookie），**没有会话密钥要配置**；
进程重启后 `src/instrumentation.ts` 会自动恢复「转写中」草稿的轮询（前提是 LFASR 凭据已配置）。

## 六、运行时数据目录（部署不覆盖 `data/`）

```
data/
├── readalong.db              # SQLite：账号、会话、内容草稿、练习记录（WAL 模式）
├── uploads/<accountId>/      # 各账号上传的视频原文件
└── content/
    ├── <accountId>/          # 各账号定稿的自定义内容包（JSON）
    └── standard/             # 管理员定稿产出的公开标准内容包（运行时写入）
```

- `scripts/deploy.sh` 让服务器 `git fetch && git reset --hard origin/main`：只覆盖 git
  追踪的文件，`data/` 等 untracked 文件**既不会被更新也不会被删除**，升级部署不动
  运行数据（账号、上传、练习记录全保留）。
- 本仓库已无随代码标准内容（`content/units/` 已移除）；标准内容全部由管理员上传
  管线制作、落在运行时目录 `data/content/standard/`。
- 不要手工改动或备份到别处后改权限——整个 `data/` 归应用运行进程读写。

## 七、全新 VPS 部署步骤（V0.2 顺序）

1. **完成第 1–4 节**（依赖、域名、防火墙、Caddy）。
2. **拉代码并装依赖**：

   ```bash
   ssh <user@VPS>
   git clone <仓库地址> /opt/english-readalong
   cd /opt/english-readalong
   export npm_config_better_sqlite3_binary_host_mirror=https://registry.npmmirror.com/-/binary/better-sqlite3
   npm ci
   ```
   （国内 VPS 拉 better-sqlite3 预编译包容易超时，上面的 mirror 与 deploy.sh 内一致。）

3. **`.env` 配置**：按第五节填写后放到 `/opt/english-readalong/.env`
   （或在本地填好，之后用 `./scripts/deploy.sh` 传输）。
4. **构建**：

   ```bash
   npm run build
   ```

5. **建首管理员**（公网无自助注册入口，ADR-0003；缺参时进入交互输入）：

   ```bash
   npx tsx --env-file=.env scripts/create-admin.ts <邮箱> <密码>
   ```

6. **（仅从 V0.1 升级的旧库）迁移练习记录归属**：把 owner 为空的旧记录归到首个
   管理员名下；幂等，可重复执行。全新库跳过此步。

   ```bash
   npx tsx --env-file=.env scripts/migrate-practice-owner.ts
   ```

7. **启动**：

   ```bash
   pm2 start npm --name english-readalong -- start && pm2 save
   ```

8. **验证**：

   - 浏览器打开 `https://<域名>` → 跳转登录页，管理员账号能登录进首页；
   - `pm2 logs english-readalong` 无启动报错；
   - 上传一段小视频 → 状态「转写中」→ 几分钟后变「未校对」（依赖真实 LFASR 凭据）；
   - 转写集成冒烟（真实调讯飞、按音频时长计费；未配凭据时打印 SKIP 并退出 0）：

     ```bash
     npx tsx --env-file=.env scripts/smoke-lfasr.ts
     ```

**之后的每次发版**：本地执行 `./scripts/deploy.sh <host>`（如 `english-vps`）——
脚本会先检查工作区干净、并列出未 push 提交让你选「push 部署最新」或「按远端部署」；
服务器 `git fetch && git reset --hard origin/main` 拉代码，单独传 `.env`、
`scripts/reset-password.ts` 与 `scripts/set-content-visibility.ts`，然后远程
`npm ci && npm run build` → `pm2 reload`。

### 从 V0.2.x 升级到 V0.3.x（发版后一次性步骤）

V0.3 起列表卡带封面与教材归属字段，`data/` 里的历史数据需要补一次：

```bash
ssh <user@VPS>
cd /opt/english-readalong
npx tsx --env-file=.env scripts/backfill-posters.ts            # 给服务器上的视频补抽封面并回填草稿
npx tsx --env-file=.env scripts/migrate-v03-standard-packs.ts  # 默认 dry-run，先核对 before/after
npx tsx --env-file=.env scripts/migrate-v03-standard-packs.ts --apply
pm2 reload english-readalong
```

- `practice_attempts` 的 `run_id`、`content_drafts` 的 `poster_path` 列由启动时 `addColumnIfMissing` 自动补，无需手工迁移
- 新增可选环境变量 `LFASR_PAUSE_MS`（断句停顿阈值，默认 700ms），不配即可
- 随代码封面 `content/media/posters/*.jpg` 随 rsync 自动同步，无需手工处理

### V0.3.6 教材内容可见性开关

- 新增 `app_settings` 表，启动时自动创建，无需手工迁移。
- **默认关闭**：家庭账号登录后看不到「教材内容」，直接落在「自定义内容」；管理员不受影响。
- 需要恢复所有账号可见时，在「管理 → 教材内容可见性」打开开关；状态存数据库，跨部署保留。
- 关闭只是访问控制，不会删除标准内容、草稿、素材或练习记录。

### V0.4 初始星星回填

部署脚本会在构建后、重启前执行 `npm run backfill:stars`。也可以手动执行：

```bash
ssh <user@host> "cd /opt/english-readalong && npm run backfill:stars"
```

- **切点只定一次**：首次执行会把上线切点与上线月份存进 `app_settings`
  （`v04_baseline_cutoff` / `v04_baseline_month`）。之后重复部署只折算切点之前的历史
  练习，不会把上线后的练习再折成新的 baseline。
- 输出会列出本次新增的 `账号 / 内容: +星星`，随后按账号打印 baseline 合计
  （如 `acct-xxx: 95 stars`），最后是本次插入行数。
- 预期量级：家长测试账号约 **95** 星；管理员约 **75** 星，另有约 **35** 星来自
  owner 为 NULL 的旧记录并入管理员（实际值取决于每句最高星合并结果）。
- 重复执行不会重复插入；回填失败不阻塞部署，修好后手动重跑即可。

### 账号运维（账号开通与密码重置）

V0.4.4 起管理页移除了「创建家长账号」「重置密码」表单（ADR-0006），V0.5 起页面上的灰色说明块也一并删除——**站内没有任何账号开通/密码重置入口**，统一在服务器上跑脚本。后端 `POST /api/admin/accounts`、`POST /api/admin/accounts/password-reset` 两个接口原样保留（仅管理员可调）。

两个脚本都在服务器仓库目录（`/opt/english-readalong`）下执行，用 `--env-file=.env` 加载环境；库路径取 `.env` 里的 `DB_PATH`，缺省为 `data/readalong.db`（见第五节），操作的就是线上库，跑完无需重启进程。

**开通管理员账号**（公网无自助注册入口，ADR-0003）：

```bash
npx tsx --env-file=.env scripts/create-admin.ts <邮箱> <密码>
```

- 缺任一参数时进入交互输入（邮箱、密码逐项提示，密码明文回显）。
- 校验：邮箱格式必须合法，密码至少 8 位；不满足直接报错退出（exit 1）。
- 邮箱重复时报 `创建失败` 并 exit 1，不会改到既有账号。

**重置任意账号（管理员或家长）密码**：

```bash
npx tsx --env-file=.env scripts/reset-password.ts <邮箱> <新密码>
```

- 两个参数都必须给出，**没有交互模式**；忘记邮箱可先查 `accounts` 表。
- 邮箱不存在、邮箱格式不对、新密码不足 8 位均报错退出。
- 新密码会明文出现在终端回显与 shell 历史里，用完建议 `history -c` 清理。
- 若账号此前因连续输错被临时锁定（15 分钟，锁定计数在内存里），`pm2 restart english-readalong` 可立即清除锁定。

### 教材内容可见性（服务器脚本切换）

V0.5.1 起管理页不再提供「教材内容可见性」开关，仅只读展示当前状态。**标准内容对家庭账号开放是强监管功能**（打开后需匹配相应监管要求，见 ADR-0007），普通切换必须在服务器执行脚本：

```bash
npx tsx --env-file=.env scripts/set-content-visibility.ts admin-only   # 收紧（默认状态，直接生效）
npx tsx --env-file=.env scripts/set-content-visibility.ts public       # 开放（需确认）
```

- `public` 不加 `--yes` 时进入交互确认：必须键入 `public` 才会生效，防止误操作；脚本自动化时用 `public --yes`。
- 切换立即写入 `app_settings`，无需重启进程；管理页刷新后状态行同步更新。
- 界面与 `PUT /api/admin/content-visibility` 均已移除写入口，脚本是唯一路径。
- 该脚本不在 git 仓库中；`./scripts/deploy.sh` 会在部署时把它单独 rsync 到服务器（本机没有时跳过，服务器已有文件保留），也可手动 scp。
- 执行前请确认：监管所需功能已就绪，且已与家人沟通影响范围。

常用命令：

```bash
ssh <user@VPS> "pm2 logs english-readalong"     # 看评分/转写日志（成功/失败/耗时）
ssh <user@VPS> "pm2 restart english-readalong"  # 改 .env 后重启生效
```

## 八、iPad 真机验收

V0.1 练习链路的 7 条快速冒烟仍有效：

1. iPad Safari 打开 `https://<域名>` → 登录后出现两个单元卡片
2. 进入 U2 → ▶ 开始 → 示范自动播放 → 播完进入录音态 → **首次会弹麦克风权限，选允许**
3. 读一句 → ✓ 读好了 → 拿到分数与星星（真讯飞评分）
4. 「🎧 听我读的」能回放；「↺ 再练一次这句」重录并刷新纪录
5. 自动流转到下一句；整单元练完出总星级
6. 飞行模式/断网重试 → 提示可重试、进度不丢
7. 退出登录后刷新 → 应回到登录页（V0.2 会话边界）

## 九、部署待办（spec 遗留，如实记录）

以下两项为 V0.2 spec 明确留到部署阶段合并处理的待办，**不阻塞功能验收**：

1. **域名备案**：已完成（2026-11）。`readaloud.com.cn`（含 www）已解析到 VPS，
   Caddy 切换为自动 HTTPS（Let's Encrypt，自动续期），旧 IP:8443 自签入口关闭。
   V0.4.3 阶段二已上线 ICP 备案号页脚（`沪ICP备2026061963号-1`，环境变量
   `READALONG_ICP_NUMBER`，根布局全站渲染含登录页）；**公安联网备案号申请中，
   通过后在同一页脚补挂**（链接 `beian.gov.cn`）。
2. **防火墙 / IP 白名单调整**：ADR-0003 以登录鉴权取代白名单作为主访问控制后，
   实际定档为「全放行 80/443，仅靠登录 + 限速」（最宽档）：主机不启用 ufw/firewalld，
   边界由腾讯云安全组控制，80/443 已对所有来源放行。**遗留小动作**：安全组里旧的
   8443 调试规则确认无回滚需要后删除。

## 十、常见问题

- **启动/上传报「生产环境未配置讯飞转写凭据」**：`.env` 缺 LFASR 三件套
  （票 13 生产守卫）。填好后 `pm2 restart english-readalong`；报错的草稿删掉重传即可。
- **重启后草稿一直「转写中」**：重启自动恢复轮询需要 LFASR 凭据（instrumentation）。
  没配凭据期间挂起的草稿不会自恢复，配好凭据重启进程；仍不动就删掉重传。
- **讯飞额度**：评测个人实名认证免费 500 次/天；LFASR 新用户礼包最多 50 小时/年。
  用超会调用失败并在 `pm2 logs` 里看到错误码。
- **动态 IP 变了打不开**：查新 IP（`curl ip.sb`）→ 更新 ufw 规则。
- **证书没签下来**：域名解析未生效或 80 端口被防火墙挡住（签发时 Caddy 需要可
  从家庭 IP 可达 80/443）。
- **Caddy 启动报错 / 站点地址为空**：确认 `/etc/caddy/domain.env` 里有
  `READALONG_SITE_ADDRESS`，且 systemd drop-in 的 `EnvironmentFile` 指向该文件；
  改完 `domain.env` 后 `sudo systemctl restart caddy`（reload 不重读 EnvironmentFile）。
  注意 `caddy validate` 在 shell 里执行时不会读 `EnvironmentFile`，需手动带变量。
- **ffmpeg 缺失**：上传时长校验（ffprobe）与「转写失败：…」里的抽音轨错误 →
  服务器 `apt install -y ffmpeg`。
- **VPS 磁盘增长**：自定义视频存 `data/uploads/`，单文件上限 200MB；留意磁盘，
  后续版本考虑清理/归档策略。
