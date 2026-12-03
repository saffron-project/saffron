# 离线字体

修改主题字体或打包资源时读取。字重与用途只见 `docs/design.md` §字体。

Geist Serif Regular、Geist 静态 SemiBold/Bold、Geist Mono 从已审定原型字体复制，授权见同目录 `OFL.txt`。完整 Noto Serif SC 可变字体（200–900，非原型的文字子集）来自 Google Fonts 仓库 `ofl/notoserifsc/NotoSerifSC[wght].ttf`，授权见 `NotoSerifSC-OFL.txt`。字体下载在开发时完成，运行时不访问网络。

核心需同时嵌入 `/plugins/_shared/fonts/` 下的文件；主题 CSS 通过该绝对资源路径引用。中文字体采用完整 TTF，保留所有汉字覆盖；体积约 24 MB。
