# Uber Eats 小插件（ubereats-cutlery）

Chrome extension for Uber Eats: auto-check cutlery, dismiss promo popups, and hide stores by Google rating or a personal block list.

在 Uber Eats 上自动勾选餐具（カトラリー）、关掉优惠弹窗、按谷歌评分隐藏店铺，也可以手动隐藏不喜欢的店。当前版本 1.3.9。

## 安装

1. Chrome 地址栏打开 `chrome://extensions`
2. 打开右上角的「开发者模式」
3. 点「加载已解压的扩展程序」，选本仓库这个文件夹
4. 打开一个新标签页即可

然后打开 Uber Eats 页面。评分过滤需要在扩展选项里填自己的 Google Places API 密钥（仓库里不含密钥）。

## 功能

- 结账时自动勾选餐具开关；不会去勾商品规格弹窗里的「勺子 / 筷子」加购项
- 关掉自己冒出来的优惠弹窗；你正在操作的窗口、商品规格窗、结账相关窗不会被关
- 隐藏没有谷歌评分（或低于你设的最低分）的店；便利店默认不查 API、也不按评分隐藏，仍可手动隐藏
- 店卡右上角点 ✕，以后不再显示这家店；选项页可以恢复
- Places API 密钥、最低评分、搜索地区、每月查询上限都在选项页，只存在这台电脑的 `chrome.storage.local`

## 图标说明

`icons/` 里是黑底绿「U」加下划线的图标，看起来接近 Uber Eats 的商标风格。公开仓库前请自行决定是否换成完全原创的图标。


## 许可证

MIT License。全文见 `LICENSE`。

