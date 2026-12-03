# Uber Eats：自动勾餐具、按评分藏店

在 Uber Eats 结账时自动勾选餐具，关掉优惠弹窗，也可以按谷歌评分或手动隐藏店铺。当前版本 1.3.9。
帮你排除幽灵外卖店，低评分店铺，和自己不喜欢的店铺

![设置页 / Options page](docs/screenshots/options.png)

*设置页：评分过滤、最低评分、搜索地区、已隐藏的店。 / Options page: rating filter, minimum rating, search region, and hidden stores.*

[中文](#中文) · [English](#english)

## 中文

### 安装

1. Chrome 地址栏打开 `chrome://extensions`
2. 打开右上角的「开发者模式」
3. 点「加载已解压的扩展程序」，选本仓库这个文件夹
4. 打开一个新标签页即可

然后打开 Uber Eats 页面。评分过滤需要在扩展选项里填自己的 Google Places API 密钥（仓库里不含密钥）。

### 功能

- 结账时自动勾选餐具开关；不会去勾商品规格弹窗里的「勺子 / 筷子」加购项
- 关掉自己冒出来的优惠弹窗；你正在操作的窗口、商品规格窗、结账相关窗不会被关
- 隐藏没有谷歌评分（或低于你设的最低分）的店；便利店默认不查 API、也不按评分隐藏，仍可手动隐藏
- 店卡右上角点 ✕，以后不再显示这家店；选项页可以恢复
- Places API 密钥、最低评分、搜索地区、每月查询上限都在选项页，只存在这台电脑的 `chrome.storage.local`

### 许可证

MIT License。全文见 `LICENSE`。

## English

On Uber Eats checkout, this extension automatically checks the cutlery option, dismisses promo popups, and can hide stores by Google rating or by hand. Current version 1.3.9.
It can also hide ghost restaurants, low-rated stores, and stores you don't like.

### Install

1. Open `chrome://extensions`
2. Turn on Developer mode at the top right
3. Click "Load unpacked" and pick this repo folder
4. Open a new tab

Then open an Uber Eats page. Rating filters need your own Google Places API key on the options page (the repo does not include a key).

### Features

- At checkout, it turns on the cutlery switch. It will not check "spoon / chopsticks" add-ons in an item's options dialog
- It closes promo popups that appear on their own. Popups you are using, item-option dialogs, and checkout-related dialogs are left alone
- It can hide stores that have no Google rating, or whose rating is below the minimum you set. Convenience stores are not queried and are not hidden by rating by default; you can still hide them by hand
- Click the X at the top right of a store card to hide that store from then on. You can restore it on the options page
- The Places API key, minimum rating, search region, and monthly query cap are on the options page. They are stored only in `chrome.storage.local` on this computer

### License

MIT License. See `LICENSE`.
