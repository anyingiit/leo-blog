# 本地运行和构建

## 本地开发

```bash
git clone --recurse-submodules <repo>
hugo server -D        # 本地预览（含草稿）
hugo new posts/<slug>.md   # 长文，写完把 draft 改成 false 再 push
hugo new notes/<slug>.md   # 短文（随笔、感想）
```

需要 Hugo Extended，版本和 `build.sh` 里锁定的一致。文章怎么写见 [writing.md](writing.md)。

`main` 不能直接推送，要开 PR 合入，合入后自动发布。

## 构建

构建命令为 `bash build.sh`：`main` 按 `hugo.yaml` 的 `baseURL` 生成，PR 的预览构建改用 `$CF_PAGES_URL`，保证预览站内链接不跳回主站。正式发布和预览都在 GitHub Actions 里构建后上传，见 [deploy.md](deploy.md)。

## Hugo 版本

Hugo 版本只锁在 `build.sh` 的 `HUGO_VERSION`（当前 0.158.0，即 PaperMod 自己的 CI 所用版本）。部署和 CI 都跑 `build.sh`，版本不符时脚本会下载官方二进制并校验 sha256。升级时改该变量及同文件里的 sha256 即可。
