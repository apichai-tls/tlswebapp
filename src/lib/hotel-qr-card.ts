import QRCode from "qrcode";

export interface HotelQrCardOptions {
  hotelName: string;
  hotelSlug: string;
  logoUrl?: string | null;
  roomNumber?: string | null;
  qrUrl: string;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Generates a high-resolution QR code PNG data URL with the Room Number badge
 * cleanly centered inside using Error Correction Level H (30% recovery) so it scans reliably.
 */
export async function generateRoomQrWithBadgeDataUrl(
  qrUrl: string,
  roomNumber?: string | null,
  size = 640
): Promise<string> {
  const baseQrUrl = await QRCode.toDataURL(qrUrl, {
    width: size,
    margin: 2,
    errorCorrectionLevel: "H",
    color: {
      dark: "#142454",
      light: "#FFFFFF",
    },
  });

  const cleanRoom = String(roomNumber || "").trim();
  if (!cleanRoom) return baseQrUrl;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return baseQrUrl;

  const qrImg = await loadImage(baseQrUrl);
  if (!qrImg) return baseQrUrl;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(qrImg, 0, 0, size, size);

  // Center room badge sized safely within Level H error correction (~22% width)
  const badgeW = cleanRoom.length >= 5 ? size * 0.28 : size * 0.24;
  const badgeH = size * 0.16;
  const bx = (size - badgeW) / 2;
  const by = (size - badgeH) / 2;

  // Outer white halo so QR modules never crowd the badge
  ctx.fillStyle = "#FFFFFF";
  roundRect(ctx, bx - 10, by - 10, badgeW + 20, badgeH + 20, 22);
  ctx.fill();

  // Inner navy border badge
  ctx.fillStyle = "#142454";
  roundRect(ctx, bx, by, badgeW, badgeH, 16);
  ctx.fill();

  // Subtle gold hairline inside badge
  ctx.strokeStyle = "#C5A46D";
  ctx.lineWidth = Math.max(2, size * 0.004);
  roundRect(ctx, bx + 5, by + 5, badgeW - 10, badgeH - 10, 12);
  ctx.stroke();

  // "ROOM" label
  ctx.fillStyle = "#E8D5B2";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(size * 0.026)}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.fillText("ROOM", size / 2, by + badgeH * 0.29);

  // Room number
  const numFontSize =
    cleanRoom.length >= 6
      ? Math.round(size * 0.048)
      : cleanRoom.length >= 4
      ? Math.round(size * 0.062)
      : Math.round(size * 0.072);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `900 ${numFontSize}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.fillText(cleanRoom, size / 2, by + badgeH * 0.67);

  return canvas.toDataURL("image/png");
}

/**
 * Generates a print-ready high-resolution (1200 x 1740 px, 300 DPI A6/4x6" ready)
 * "Laundry Service" card featuring the hotel logo, room number inside the QR code,
 * and elegant hospitality framing ready to send to the printer.
 */
export async function generatePrintReadyLaundryCardDataUrl(
  opts: HotelQrCardOptions
): Promise<string> {
  const W = 1200;
  const H = 1740;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return generateRoomQrWithBadgeDataUrl(opts.qrUrl, opts.roomNumber, 900);
  }

  // Crisp pure-white print background
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);

  // Soft outer frame border (navy) + inner champagne gold hairline
  ctx.strokeStyle = "#142454";
  ctx.lineWidth = 6;
  roundRect(ctx, 44, 44, W - 88, H - 88, 28);
  ctx.stroke();

  ctx.strokeStyle = "#C5A46D";
  ctx.lineWidth = 2.5;
  roundRect(ctx, 64, 64, W - 128, H - 128, 20);
  ctx.stroke();

  // Top subtle accent bar
  ctx.fillStyle = "#142454";
  roundRect(ctx, 180, 100, W - 360, 8, 4);
  ctx.fill();

  // 1. Hotel Logo (top zone)
  let currentY = 140;
  const logoImg = opts.logoUrl ? await loadImage(opts.logoUrl) : null;
  if (logoImg) {
    const maxLogoW = 680;
    const maxLogoH = 260;
    const ratio = Math.min(maxLogoW / logoImg.width, maxLogoH / logoImg.height);
    const lw = logoImg.width * ratio;
    const lh = logoImg.height * ratio;
    ctx.drawImage(logoImg, (W - lw) / 2, currentY + (maxLogoH - lh) / 2, lw, lh);
    currentY += maxLogoH + 18;
  } else {
    ctx.fillStyle = "#142454";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 50px Georgia, 'Times New Roman', serif";
    ctx.fillText(opts.hotelName.toUpperCase(), W / 2, currentY + 110);
    currentY += 200;
  }

  // Gold divider with diamond accent
  ctx.strokeStyle = "#C5A46D";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(220, currentY);
  ctx.lineTo(W / 2 - 26, currentY);
  ctx.moveTo(W / 2 + 26, currentY);
  ctx.lineTo(W - 220, currentY);
  ctx.stroke();

  ctx.save();
  ctx.translate(W / 2, currentY);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#C5A46D";
  ctx.fillRect(-8, -8, 16, 16);
  ctx.restore();

  // 2. Title: "LAUNDRY SERVICE"
  currentY += 76;
  ctx.fillStyle = "#142454";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "800 72px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("LAUNDRY SERVICE", W / 2, currentY);

  currentY += 56;
  ctx.fillStyle = "#8C6F3F";
  ctx.font = "600 32px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("บริการซักรีดสำหรับผู้เข้าพัก", W / 2, currentY);

  currentY += 56;
  ctx.fillStyle = "#475569";
  ctx.font = "500 28px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("Scan the QR code below to place your order & track status", W / 2, currentY);

  // 3. High-Res QR Code with Room Number in Center
  currentY += 48;
  const qrBoxSize = 720;
  const qrX = (W - qrBoxSize) / 2;

  // Soft shadow box behind QR
  ctx.save();
  ctx.fillStyle = "#F8FAFC";
  roundRect(ctx, qrX - 24, currentY - 24, qrBoxSize + 48, qrBoxSize + 48, 36);
  ctx.fill();
  ctx.strokeStyle = "#E2E8F0";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  const qrWithBadgeUrl = await generateRoomQrWithBadgeDataUrl(
    opts.qrUrl,
    opts.roomNumber,
    900
  );
  const qrImg = await loadImage(qrWithBadgeUrl);
  if (qrImg) {
    ctx.drawImage(qrImg, qrX, currentY, qrBoxSize, qrBoxSize);
  }

  currentY += qrBoxSize + 72;

  // 4. Room Number Pill Callout (if specified)
  const cleanRoom = String(opts.roomNumber || "").trim();
  if (cleanRoom) {
    const pillW = Math.max(360, 220 + cleanRoom.length * 36);
    const pillH = 74;
    ctx.fillStyle = "#142454";
    roundRect(ctx, (W - pillW) / 2, currentY - pillH / 2, pillW, pillH, 37);
    ctx.fill();

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "800 34px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.fillText(`ROOM  ${cleanRoom}`, W / 2, currentY + 1);
    currentY += 74;
  }

  // 5. Footer Info
  ctx.fillStyle = "#334155";
  ctx.font = "600 26px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("Standard & Express Same-Day Delivery Available", W / 2, currentY);

  currentY += 42;
  ctx.fillStyle = "#64748B";
  ctx.font = "500 22px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText(opts.hotelName, W / 2, currentY);

  // Bottom bar
  ctx.fillStyle = "#142454";
  roundRect(ctx, 64, H - 146, W - 128, 82, 18);
  ctx.fill();
  ctx.fillStyle = "#E8D5B2";
  ctx.font = "700 22px system-ui, -apple-system, 'Segoe UI', sans-serif";
  ctx.fillText("POWERED BY THAT LAUNDRY SHOP  •  IN-ROOM VALET CARE", W / 2, H - 104);

  return canvas.toDataURL("image/png");
}
