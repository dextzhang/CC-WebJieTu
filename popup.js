document.addEventListener("DOMContentLoaded", () => {
  const btnFull = document.getElementById("btn-full");
  const btnVisible = document.getElementById("btn-visible");
  const btnDelay = document.getElementById("btn-delay");

  // 长截图点击事件
  btnFull.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "start_full_screenshot" });
  });

  // 可视区截图点击事件
  btnVisible.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "start_visible_screenshot" });
  });

  // 延迟 3 秒截图点击事件
  btnDelay.addEventListener("click", () => {
    startDelayScreenshot();
  });
});

// 延迟截图倒计时逻辑
function startDelayScreenshot() {
  const overlay = document.getElementById("countdown-overlay");
  const numEl = document.getElementById("countdown-number");
  
  overlay.style.display = "flex";
  let count = 3;
  numEl.innerText = count;

  const timer = setInterval(() => {
    count--;
    if (count <= 0) {
      clearInterval(timer);
      sendMessageToActiveTab({ action: "start_visible_screenshot" });
    } else {
      numEl.innerText = count;
    }
  }, 1000);
}

// 统一封装消息发送，包含安全检测与错误提示
function sendMessageToActiveTab(message) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs || tabs.length === 0) {
      alert("无法获取当前活动标签页");
      return;
    }

    const activeTab = tabs[0];
    const url = activeTab.url || "";

    // 排除 chrome://, edge://, chrome-extension://, chrome.google.com/webstore 等系统限制页面
    if (
      url.startsWith("chrome://") ||
      url.startsWith("edge://") ||
      url.startsWith("chrome-extension://") ||
      url.startsWith("chrome.google.com/webstore") ||
      url.startsWith("chromewebstore.google.com")
    ) {
      alert(
        "【安全限制】\n由于浏览器的安全保护机制，此网页（系统页面/应用商店）禁止注入截图脚本。\n\n请在普通的 Web 网页上使用 CC 截图插件！"
      );
      window.close();
      return;
    }

    // 发送消息给 content.js
    chrome.tabs.sendMessage(activeTab.id, message, (response) => {
      // 捕获脚本未加载成功的错误（例如刚载入网页或页面未加载完毕）
      if (chrome.runtime.lastError) {
        console.warn("content.js not active yet: ", chrome.runtime.lastError.message);
        
        // 尝试向页面动态注入 content.js (有些页面可能打开了但尚未执行 content script)
        chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          files: ["content.js"]
        }, () => {
          if (chrome.runtime.lastError) {
            alert(
              "【无法注入脚本】\n可能该页面正在加载，或者此站点安全策略限制了外部脚本注入。\n错误详情: " +
              chrome.runtime.lastError.message
            );
            window.close();
          } else {
            // 重新发送
            setTimeout(() => {
              chrome.tabs.sendMessage(activeTab.id, message, () => {
                window.close();
              });
            }, 100);
          }
        });
      } else {
        // 成功发送后关闭 Popup
        window.close();
      }
    });
  });
}
