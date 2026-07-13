let screenshotsData = null;
let originalCanvas = null;
let currentBlob = null;
let zoomLevel = 1.0;
let pageTitle = "长截图";
let dpr = 1.0;

// 裁剪状态变量
let isCropMode = false;
let isDrawingCrop = false;
let cropStart = { x: 0, y: 0 };
let cropBoxData = { left: 0, top: 0, width: 0, height: 0 };

// 页面加载完成后向 background.js 获取截图数据
document.addEventListener("DOMContentLoaded", () => {
  originalCanvas = document.getElementById("stitch-canvas");
  
  chrome.runtime.sendMessage({ action: "get_screenshots" }, (data) => {
    if (!data || !data.screenshots || data.screenshots.length === 0) {
      showError("未获取到截图数据，请返回网页重新截图。");
      return;
    }
    screenshotsData = data;
    pageTitle = data.title || "长截图";
    
    // 初始化拼接
    stitchImages();
  });
  
  initUIEvents();
});

// 显示错误提示
function showError(msg) {
  const loading = document.getElementById("loading-overlay");
  if (loading) {
    loading.innerHTML = `
      <div style="color:#ef4444; font-size: 40px; margin-bottom: 12px;">⚠</div>
      <div class="loading-text" style="color:#ef4444; font-weight:bold;">${msg}</div>
    `;
  }
  showToast(msg);
}

// 吐司通知
function showToast(message) {
  const toast = document.getElementById("toast");
  toast.innerText = message;
  toast.classList.add("show");
  setTimeout(() => {
    toast.classList.remove("show");
  }, 2500);
}

// 异步加载所有图片帧
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片帧加载失败"));
    img.src = src;
  });
}

// 拼合图像核心逻辑
async function stitchImages() {
  const { screenshots, totalWidth, totalHeight, viewportWidth, viewportHeight } = screenshotsData;
  const numFrames = screenshots.length;

  try {
    // 异步并行载入所有图片
    const loadPromises = screenshots.map((item) => loadImage(item.dataUrl));
    const images = await Promise.all(loadPromises);

    // 动态计算设备像素比 DPR
    // 用第一张截图的物理宽度对比视口宽度
    const firstImg = images[0];
    dpr = firstImg.naturalWidth / viewportWidth;

    // 设置画布物理像素尺寸
    originalCanvas.width = totalWidth * dpr;
    originalCanvas.height = totalHeight * dpr;
    const ctx = originalCanvas.getContext("2d");

    // 绘制每一帧，按照对应的 Y 坐标绘制（自动覆盖重叠区域）
    images.forEach((img, index) => {
      const yOffset = screenshots[index].y * dpr;
      ctx.drawImage(img, 0, yOffset);
    });

    // 将画布内容转换为 Blob 用于展示和下载
    originalCanvas.toBlob((blob) => {
      currentBlob = blob;
      const imageUrl = URL.createObjectURL(blob);

      // 创建预览 img 标签
      const imgEl = document.createElement("img");
      imgEl.src = imageUrl;
      imgEl.id = "result-image";
      
      const wrapper = document.getElementById("image-wrapper");
      // 移除 loading 遮罩
      const loading = document.getElementById("loading-overlay");
      if (loading) loading.remove();
      
      // 插入图片
      wrapper.appendChild(imgEl);

      // 更新侧边栏参数
      document.getElementById("val-width").innerText = `${totalWidth} px`;
      document.getElementById("val-height").innerText = `${totalHeight} px`;
      document.getElementById("val-frames").innerText = `${numFrames} 屏`;
      document.getElementById("val-dpr").innerText = `${dpr.toFixed(1)}x`;

      // 解锁顶部按钮
      document.getElementById("btn-crop").removeAttribute("disabled");
      document.getElementById("btn-copy").removeAttribute("disabled");
      document.getElementById("btn-download").removeAttribute("disabled");

      // 调整为自适应比例
      zoomToFit();
      
      document.getElementById("status-text").innerText = "拼合完成";
      document.getElementById("status-badge").style.background = "rgba(16, 185, 129, 0.1)";
      document.getElementById("status-badge").style.borderColor = "rgba(16, 185, 129, 0.3)";
      document.querySelector(".pulse-dot").style.backgroundColor = "var(--success-color)";
      
      showToast("拼合成长图成功！");
    }, "image/png");

  } catch (error) {
    showError("拼合失败：" + error.message);
  }
}

// 初始化所有 UI 交互事件
function initUIEvents() {
  // 缩放按钮
  document.getElementById("btn-zoom-in").addEventListener("click", () => adjustZoom(0.1));
  document.getElementById("btn-zoom-out").addEventListener("click", () => adjustZoom(-0.1));
  document.getElementById("btn-zoom-fit").addEventListener("click", zoomToFit);
  document.getElementById("btn-zoom-100").addEventListener("click", zoomTo100);

  // 下载与复制
  document.getElementById("btn-download").addEventListener("click", downloadImage);
  document.getElementById("btn-copy").addEventListener("click", copyToClipboard);

  // 裁剪模式切换
  const btnCrop = document.getElementById("btn-crop");
  const cropOverlay = document.getElementById("crop-overlay");
  const cropTips = document.getElementById("crop-tips");
  const sidebar = document.getElementById("app-sidebar");

  btnCrop.addEventListener("click", () => {
    isCropMode = true;
    cropOverlay.style.display = "block";
    cropTips.style.display = "block";
    btnCrop.classList.add("btn-primary");
    showToast("已进入裁剪模式，请在图上拖拽框选");
  });

  // 取消裁剪
  document.getElementById("btn-crop-cancel").addEventListener("click", cancelCrop);
  
  // 确认裁剪并下载
  document.getElementById("btn-crop-confirm").addEventListener("click", confirmCropAndDownload);

  // 裁剪鼠标交互
  const imageWrapper = document.getElementById("image-wrapper");
  const cropBox = document.getElementById("crop-box");

  cropOverlay.addEventListener("mousedown", (e) => {
    if (!isCropMode) return;
    isDrawingCrop = true;
    cropBox.style.display = "none";
    
    const rect = imageWrapper.getBoundingClientRect();
    // 鼠标在 image-wrapper 内部的相对 CSS 坐标（需除去 scale 影响）
    // 注意 clientX 需要根据 transform: scale 做换算
    cropStart.x = (e.clientX - rect.left) / zoomLevel;
    cropStart.y = (e.clientY - rect.top) / zoomLevel;
  });

  cropOverlay.addEventListener("mousemove", (e) => {
    if (!isCropMode || !isDrawingCrop) return;
    
    const rect = imageWrapper.getBoundingClientRect();
    const curX = (e.clientX - rect.left) / zoomLevel;
    const curY = (e.clientY - rect.top) / zoomLevel;

    // 限制在图片范围内
    const imgWidth = imageWrapper.clientWidth;
    const imgHeight = imageWrapper.clientHeight;
    
    const x = Math.max(0, Math.min(cropStart.x, imgWidth));
    const y = Math.max(0, Math.min(cropStart.y, imgHeight));
    const w = Math.max(0, Math.min(Math.abs(curX - cropStart.x), imgWidth - x));
    const h = Math.max(0, Math.min(Math.abs(curY - cropStart.y), imgHeight - y));

    cropBoxData.left = Math.min(cropStart.x, curX);
    cropBoxData.top = Math.min(cropStart.y, curY);
    cropBoxData.width = w;
    cropBoxData.height = h;

    // 渲染裁剪框
    cropBox.style.left = `${cropBoxData.left}px`;
    cropBox.style.top = `${cropBoxData.top}px`;
    cropBox.style.width = `${cropBoxData.width}px`;
    cropBox.style.height = `${cropBoxData.height}px`;
    cropBox.style.display = "block";

    // 实时计算物理分辨率大小并更新提示
    const realW = Math.round(w * dpr);
    const realH = Math.round(h * dpr);
    document.getElementById("crop-size").innerText = `${realW} x ${realH} px`;
  });

  document.addEventListener("mouseup", () => {
    if (isCropMode && isDrawingCrop) {
      isDrawingCrop = false;
    }
  });
}

// 调整大图展示的 CSS Scale
function updateImageScale() {
  const wrapper = document.getElementById("image-wrapper");
  wrapper.style.transform = `scale(${zoomLevel})`;
  document.getElementById("zoom-level").innerText = `${Math.round(zoomLevel * 100)}%`;
}

// 缩放调节
function adjustZoom(delta) {
  zoomLevel = Math.max(0.1, Math.min(3.0, zoomLevel + delta));
  updateImageScale();
}

// 自适应视口大小
function zoomToFit() {
  const previewArea = document.getElementById("preview-area");
  const wrapper = document.getElementById("image-wrapper");
  
  if (!wrapper || wrapper.clientWidth === 0) return;

  // 自适应宽度，两侧留出 48px padding
  const fitWidthZoom = (previewArea.clientWidth - 96) / wrapper.clientWidth;
  
  // 对于超长图，如果按高度自适应会缩得极小，我们只按照宽度自适应
  zoomLevel = Math.max(0.05, Math.min(1.0, fitWidthZoom));
  updateImageScale();
}

// 100% 原始大小
function zoomTo100() {
  zoomLevel = 1.0;
  updateImageScale();
}

// 下载整张长图
function downloadImage() {
  if (!currentBlob) return;
  
  const cleanTitle = pageTitle.replace(/[\\/:*?"<>|]/g, "_");
  const filename = `CC长截图_${cleanTitle}.png`;
  
  try {
    chrome.downloads.download({
      url: URL.createObjectURL(currentBlob),
      filename: filename,
      saveAs: true
    }, () => {
      showToast("保存图片成功！");
    });
  } catch (e) {
    // 降级使用普通 <a> 标签下载
    const a = document.createElement("a");
    a.href = URL.createObjectURL(currentBlob);
    a.download = filename;
    a.click();
    showToast("图片已触发下载！");
  }
}

// 将长图写入剪切板
function copyToClipboard() {
  if (!currentBlob) return;
  
  if (navigator.clipboard && window.ClipboardItem) {
    navigator.clipboard.write([
      new ClipboardItem({
        "image/png": currentBlob
      })
    ]).then(() => {
      showToast("长截图已成功复制到剪贴板！");
    }).catch((err) => {
      console.error(err);
      showToast("复制失败，您的浏览器可能限制了此尺寸大图的剪贴板写入。");
    });
  } else {
    showToast("浏览器不支持 Clipboard API");
  }
}

// 取消裁剪模式
function cancelCrop() {
  isCropMode = false;
  isDrawingCrop = false;
  document.getElementById("crop-overlay").style.display = "none";
  document.getElementById("crop-box").style.display = "none";
  document.getElementById("crop-tips").style.display = "none";
  document.getElementById("btn-crop").classList.remove("btn-primary");
}

// 确认裁剪并下载选中区域
function confirmCropAndDownload() {
  const { width, height, left, top } = cropBoxData;
  if (width < 5 || height < 5) {
    showToast("框选区域过小，请重新选择裁剪范围！");
    return;
  }

  // 映射到 Canvas 物理像素坐标
  const sx = left * dpr;
  const sy = top * dpr;
  const sw = width * dpr;
  const sh = height * dpr;

  // 创建一个新画布提取选区
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cropCtx = cropCanvas.getContext("2d");

  // 绘图
  cropCtx.drawImage(originalCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  cropCanvas.toBlob((blob) => {
    const cropUrl = URL.createObjectURL(blob);
    const cleanTitle = pageTitle.replace(/[\\/:*?"<>|]/g, "_");
    const filename = `CC长截图_裁剪_${cleanTitle}.png`;

    try {
      chrome.downloads.download({
        url: cropUrl,
        filename: filename,
        saveAs: true
      }, () => {
        showToast("裁剪下载成功！");
        cancelCrop();
      });
    } catch (e) {
      const a = document.createElement("a");
      a.href = cropUrl;
      a.download = filename;
      a.click();
      showToast("裁剪下载成功！");
      cancelCrop();
    }
  }, "image/png");
}
