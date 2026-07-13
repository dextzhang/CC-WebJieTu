// 监听来自 popup 的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "start_full_screenshot") {
    captureFullPage();
    sendResponse({ status: "started" });
  } else if (request.action === "start_visible_screenshot") {
    captureVisibleArea();
    sendResponse({ status: "started" });
  }
});

// 识别可见的 fixed 和 sticky 元素并记录，用于临时隐藏
function getFixedAndStickyElements() {
  const elements = document.querySelectorAll("*");
  const fixedElements = [];
  
  elements.forEach((el) => {
    try {
      const style = window.getComputedStyle(el);
      const position = style.position;
      const display = style.display;
      const visibility = style.visibility;
      const opacity = parseFloat(style.opacity);
      
      if (
        (position === "fixed" || position === "sticky") &&
        display !== "none" &&
        visibility !== "hidden" &&
        opacity > 0
      ) {
        const rect = el.getBoundingClientRect();
        
        // 排除可能作为网页背景的全屏/大屏层
        const isFullScreenBg =
          rect.width >= window.innerWidth - 30 &&
          rect.height >= window.innerHeight - 30 &&
          (parseInt(style.zIndex) < 0 || isNaN(parseInt(style.zIndex)));
          
        if (isFullScreenBg) return;

        // 宽大侧栏（width >= 120px 且 height >= 120px）通常是布局骨架，不予隐藏。
        const isSmallSuspended = rect.width < 120 || rect.height < 120;
        
        if (isSmallSuspended) {
          fixedElements.push(el);
        }
      }
    } catch (e) {
      // 忽略无法读取样式的节点
    }
  });
  return fixedElements;
}

// 延迟辅助函数
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 记录上一次成功截图的时间戳，防止超限
let lastCaptureTime = 0;
// 设定最小两次截图之间的时间物理间隔（毫秒），每秒截图限制在2次以内，完美避开浏览器限制
const MIN_CAPTURE_INTERVAL = 500;

// 节流安全截图函数，防止触发 MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND 配额限制
async function safeCapture() {
  const now = Date.now();
  const timeSinceLast = now - lastCaptureTime;
  
  // 如果两次截图间隔小于安全限制，强行挂起代码补齐时间
  if (timeSinceLast < MIN_CAPTURE_INTERVAL) {
    const waitTime = MIN_CAPTURE_INTERVAL - timeSinceLast;
    await delay(waitTime);
  }
  
  // 发送截图消息
  const response = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "capture" }, resolve);
  });
  
  // 更新截图时间戳
  lastCaptureTime = Date.now();
  return response;
}

// 可视区域截图
async function captureVisibleArea() {
  const response = await safeCapture();
  
  if (response && response.status === "success") {
    chrome.runtime.sendMessage({
      action: "save_screenshots",
      screenshots: [{ dataUrl: response.dataUrl, y: 0 }],
      totalWidth: window.innerWidth,
      totalHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      title: document.title || "可视区截图"
    });
  } else {
    alert("截图失败: " + (response ? response.message : "未知错误"));
  }
}

// 整页长截图核心逻辑
async function captureFullPage() {
  // 1. 记录原始滚动位置和原始网页标题
  const originalScrollX = window.scrollX;
  const originalScrollY = window.scrollY;
  const originalTitle = document.title || "网页";

  // 2. 强行先滚动回网页最顶端，确保第一页内容从最上方开始截取
  window.scrollTo(0, 0);
  await delay(180);

  // 3. 隐藏滚动条以避免拼接长图时出现滚动条黑线
  const originalOverflow = document.documentElement.style.overflow;
  const originalBodyOverflow = document.body.style.overflow;
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  
  // 强制重绘
  void document.documentElement.offsetHeight;

  // 4. 获取视口与整页的物理尺寸
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const totalWidth = Math.max(
    document.documentElement.scrollWidth,
    document.body.scrollWidth,
    document.documentElement.clientWidth
  );
  const totalHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body.scrollHeight,
    document.documentElement.clientHeight
  );

  // 5. 扫描并获取所有需要隐藏的 fixed 和 sticky 悬浮物，记录其样式以备恢复
  const fixedElements = getFixedAndStickyElements();
  const savedStyles = [];
  fixedElements.forEach((el) => {
    savedStyles.push({
      element: el,
      originalVisibility: el.style.visibility
    });
  });

  // 更新初始标题和角标
  document.title = `[准备截图...] ${originalTitle}`;
  chrome.runtime.sendMessage({ action: "update_badge", text: "0%" });
  await delay(100);

  // 精准计算每次滚动的 Y 坐标序列，最后一帧贴底
  const scrollPositions = [];
  let currentY = 0;
  while (currentY < totalHeight) {
    scrollPositions.push(currentY);
    if (currentY + viewportHeight >= totalHeight) {
      break;
    }
    currentY += viewportHeight;
    // 修正最后一帧
    if (currentY + viewportHeight > totalHeight && currentY < totalHeight) {
      currentY = totalHeight - viewportHeight;
    }
  }

  const totalFrames = scrollPositions.length;
  const screenshots = [];
  let isFailed = false;
  let failedReason = "";

  // 6. 循环滚动网页并截屏
  for (let i = 0; i < totalFrames; i++) {
    const yPos = scrollPositions[i];
    window.scrollTo(0, yPos);
    
    // 每次滚动后延迟 250ms，留时间给页面懒加载和重绘渲染
    await delay(250);
    
    // 原生角标和标题进度提示
    const percentStr = `${Math.round(((i + 1) / totalFrames) * 100)}%`;
    document.title = `[截图 ${i + 1}/${totalFrames}] ${originalTitle}`;
    chrome.runtime.sendMessage({ action: "update_badge", text: percentStr });

    // 请求 background.js 截取当前视口 (使用安全节流函数)
    try {
      const response = await safeCapture();

      if (response && response.status === "success") {
        screenshots.push({
          dataUrl: response.dataUrl,
          y: yPos
        });
      } else {
        isFailed = true;
        failedReason = response ? response.message : "捕获视口失败";
        break;
      }

      // 第一帧截图成功完成后，开始隐藏小尺寸悬浮元素
      if (i === 0 && fixedElements.length > 0) {
        fixedElements.forEach((el) => {
          el.style.visibility = "hidden";
        });
        void document.documentElement.offsetHeight;
      }

    } catch (e) {
      isFailed = true;
      failedReason = e.message;
      break;
    }
  }

  // 7. 恢复网页原始滚动状态、标题与滚动条样式
  window.scrollTo(originalScrollX, originalScrollY);
  document.title = originalTitle;
  document.documentElement.style.overflow = originalOverflow;
  document.body.style.overflow = originalBodyOverflow;

  // 清除扩展角标
  chrome.runtime.sendMessage({ action: "clear_badge" });

  // 还原被隐藏的悬浮物样式
  savedStyles.forEach((item) => {
    item.element.style.visibility = item.originalVisibility;
  });

  if (isFailed) {
    alert("截图失败: " + failedReason);
    return;
  }

  // 将所有图片帧和页面坐标数据发送至后台并打开 result.html
  chrome.runtime.sendMessage({
    action: "save_screenshots",
    screenshots: screenshots,
    totalWidth: totalWidth,
    totalHeight: totalHeight,
    viewportWidth: viewportWidth,
    viewportHeight: viewportHeight,
    title: originalTitle
  });
}
