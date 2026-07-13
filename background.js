// 缓存截图数据的全局变量
let screenshotsData = null;

// 监听消息
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "capture") {
    // 捕获当前活动标签页的视口
    chrome.tabs.captureVisibleTab(null, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        sendResponse({ status: "error", message: chrome.runtime.lastError.message });
      } else {
        sendResponse({ status: "success", dataUrl: dataUrl });
      }
    });
    return true; // 保持通道开启以进行异步回答
  }

  if (message.action === "save_screenshots") {
    // 暂存截图数据
    screenshotsData = {
      screenshots: message.screenshots,
      totalWidth: message.totalWidth,
      totalHeight: message.totalHeight,
      viewportWidth: message.viewportWidth,
      viewportHeight: message.viewportHeight,
      title: message.title
    };
    
    // 打开拼接结果页面
    chrome.tabs.create({ url: chrome.runtime.getURL("result.html") }, (tab) => {
      sendResponse({ status: "success" });
    });
    return true;
  }

  if (message.action === "get_screenshots") {
    // 将数据返回给 result.js 并释放内存
    sendResponse(screenshotsData);
    screenshotsData = null;
    return true;
  }

  // 极简角标进度提示（素雅深灰底色）
  if (message.action === "update_badge") {
    chrome.action.setBadgeText({ text: message.text });
    chrome.action.setBadgeBackgroundColor({ color: "#48484a" }); // 温暖石墨灰
    sendResponse({ status: "success" });
    return true;
  }

  if (message.action === "clear_badge") {
    chrome.action.setBadgeText({ text: "" });
    sendResponse({ status: "success" });
    return true;
  }
});
