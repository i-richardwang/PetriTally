Windows now verifies the training device once per Worker launch, streamlining GPU runtime selection and reporting clearer diagnostics if the CUDA check fails. Install this version over 0.1.3, open SeedBuddy and let the Worker finish preparing. The tray shows the training device. If you are currently training, finish or pause the run before closing the old app to upgrade.

Choose the SeedBuddy installer for your computer.

- **Windows x64 (Intel or AMD)**. Download and run `SeedBuddy-…-win-x64-setup.exe`, then open SeedBuddy from the Start menu. Windows may show an unknown-publisher prompt for this unsigned installer.
- **Mac with Apple Silicon**. Open `SeedBuddy-…-mac-arm64.dmg` and drag SeedBuddy into Applications. If macOS cannot verify the developer on first launch, choose Done, open System Settings → Privacy & Security, and choose Open Anyway beside SeedBuddy.

Enter your workbench address and sign in. See [Desktop app](https://github.com/i-richardwang/SeedBuddy/blob/main/docs/desktop.md) for details.

---

Windows 现已优化为每次启动计算节点时统一验证一次训练设备，简化了 GPU 环境选择并在验证失败时给出更清晰的排查提示。已安装 0.1.3 的用户可以直接运行新版安装包进行升级。打开后等待计算节点就绪，再从系统托盘查看实际训练设备。如果正在训练，请先等本次任务结束或在工作台暂停，再退出旧版进行升级。

根据电脑选择 SeedBuddy 安装包。

- **Windows x64（Intel 或 AMD）**。下载并运行 `SeedBuddy-…-win-x64-setup.exe`，然后从开始菜单打开 SeedBuddy。安装包未签名，Windows 可能会提示发布者未知。
- **Apple 芯片 Mac**。打开 `SeedBuddy-…-mac-arm64.dmg`，把 SeedBuddy 拖入「应用程序」。如果首次打开时 macOS 提示无法验证开发者，点「完成」，再到「系统设置 → 隐私与安全性」，点 SeedBuddy 旁的「仍要打开」。

打开 SeedBuddy 后，输入工作台地址并登录。
