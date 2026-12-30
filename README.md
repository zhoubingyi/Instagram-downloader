# Instagram 图组下载助手

[安装到篡改猴](https://raw.githubusercontent.com/zhoubingyi/Instagram-downloader/main/Instagram-downloader.user.js)

登录 Instagram 网页版后，点击下载图标保存当前帖子。单张图片或单个视频直接保存，多项媒体按帖子顺序编号并打包为 ZIP。点击外链图标打开当前项。头像和限时动态也可以单独保存。

文件名采用 `Instagram-用户名-YYYYMMDD_HHmmss`，按本地时区显示发布时间。头像或无法读取发布时间时使用下载时间。图组内的文件在末尾追加 `-01`、`-02` 等序号。

打开普通限时动态或精选动态（Highlights），点击页面右上角的下载图标，即可保存当前账号的整组快拍或当前精选合集中的全部图片与视频。多条动态按播放顺序打包成 ZIP，文件名使用各自的发布时间，压缩包使用第一条的发布时间。外链按钮仍然只打开当前一条。仅适用于当前账号可查看的动态。

- Alt + K 下载，Alt + I 打开当前项
- Alt + J 和 Alt + L 切换上一项和下一项

如果无法读取完整图组，请打开帖子详情页重试。请仅下载有权保存的内容。

## 更新

篡改猴按设置的周期检查 main 分支上的脚本版本。首次安装后请停用重复的旧版脚本。

在本地克隆中执行一次 `git config --local core.hooksPath .githooks` 可启用提交时自动递增补丁版本，需要 Perl。直接在 GitHub 网页编辑时请手动提高 `@version`。推送到 main 后可在篡改猴中检查更新。

作者 zhoubingyi
