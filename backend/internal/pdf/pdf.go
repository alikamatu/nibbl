package pdf

import (
	"bytes"
	"fmt"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-pdf/fpdf"
	"github.com/nibbl-menu/nibbl/internal/media"
	"github.com/nibbl-menu/nibbl/internal/model"
	"github.com/nibbl-menu/nibbl/internal/money"
	"github.com/skip2/go-qrcode"
)

const (
	midnightR, midnightG, midnightB = 11, 31, 51
	blueR, blueG, blueB             = 46, 91, 255
	limeR, limeG, limeB             = 200, 243, 77
	slateR, slateG, slateB          = 91, 107, 127
	mistR, mistG, mistB             = 220, 228, 238
)

func loadFonts(pdf *fpdf.Fpdf, fontDir string) error {
	pdf.AddUTF8Font("Jakarta", "", filepath.Join(fontDir, "PlusJakartaSans-800.ttf"))
	pdf.AddUTF8Font("Inter", "", filepath.Join(fontDir, "Inter-400.ttf"))
	pdf.AddUTF8Font("InterBold", "", filepath.Join(fontDir, "Inter-700.ttf"))
	pdf.AddUTF8Font("Mono", "", filepath.Join(fontDir, "JetBrainsMono-500.ttf"))
	pdf.AddUTF8Font("MonoBold", "", filepath.Join(fontDir, "JetBrainsMono-700.ttf"))
	return pdf.Error()
}

func pngBytes(content string, size int) ([]byte, error) {
	code, err := qrcode.New(content, qrcode.High)
	if err != nil {
		return nil, err
	}
	code.DisableBorder = false
	code.ForegroundColor = color.RGBA{R: midnightR, G: midnightG, B: midnightB, A: 255}
	code.BackgroundColor = color.White
	img := code.Image(size)
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// RenderReceipt draws a Clean Scan receipt: white card, mono lines, a Signal Lime coupon block.
// RenderReceipt draws a receipt. logo is the restaurant's PNG or JPEG logo;
// when it is empty or unreadable the Nibbl logo is used.
func RenderReceipt(fontDir, brandDir string, rec model.Receipt, logo []byte) ([]byte, error) {
	modLines := 0
	for _, ln := range rec.Lines {
		modLines += len(ln.Modifiers)
	}
	height := 174.0 + float64(len(rec.Lines)+modLines)*7 + float64(len(contactLines(rec)))*5
	if rec.Tip > 0 {
		height += 7
	}
	if rec.DeliveryFee > 0 {
		height += 7
	}
	if rec.CouponCode != "" {
		height += 42
	}
	if height < 200 {
		height = 200
	}
	doc := fpdf.NewCustom(&fpdf.InitType{
		OrientationStr: "P",
		UnitStr:        "mm",
		Size:           fpdf.SizeType{Wd: 92, Ht: height},
	})
	doc.SetMargins(8, 8, 8)
	doc.SetAutoPageBreak(false, 0)
	doc.SetFontLocation("")
	if err := loadFonts(doc, fontDir); err != nil {
		return nil, err
	}
	doc.AddPage()
	doc.SetFillColor(255, 255, 255)
	doc.Rect(0, 0, 92, height, "F")

	if !restaurantLogo(doc, logo) {
		nibbl := filepath.Join(brandDir, "nibbl-logo-horizontal-fullcolour-800w.png")
		if _, err := os.Stat(nibbl); err == nil {
			doc.ImageOptions(nibbl, 28, 8, 36, 0, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
		}
	}
	y := 24.0
	doc.SetFont("Jakarta", "", 16)
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.SetXY(8, y)
	doc.CellFormat(76, 7, rec.RestaurantName, "", 0, "C", false, 0, "")
	y += 8
	if rec.Address != "" {
		doc.SetFont("Inter", "", 8)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.SetXY(8, y)
		doc.CellFormat(76, 4, rec.Address, "", 0, "C", false, 0, "")
		y += 5
	}
	contactLines := contactLines(rec)
	for _, line := range contactLines {
		doc.SetFont("Inter", "", 8)
		doc.SetTextColor(slateR, slateG, slateB)
		doc.SetXY(8, y)
		doc.CellFormat(76, 4, line, "", 0, "C", false, 0, "")
		y += 4.5
	}
	if rec.Address != "" || len(contactLines) > 0 {
		y++
	}
	y = dash(doc, y)
	y = pair(doc, y, "Mono", 8, slateR, slateG, slateB, "Receipt "+rec.Number, rec.TableLabel)
	y = pair(doc, y, "Mono", 8, slateR, slateG, slateB, rec.CreatedAt.UTC().Format("02 Jan 2006"), rec.CreatedAt.UTC().Format("15:04"))
	y = dash(doc, y+1)

	for _, ln := range rec.Lines {
		itemAmount := ln.UnitPrice * int64(ln.Qty)
		y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, fmt.Sprintf("%d × %s", ln.Qty, ln.Name), money.Format(itemAmount, rec.Currency))
		for _, m := range ln.Modifiers {
			y = pair(doc, y, "Mono", 8, slateR, slateG, slateB, "    + "+m.Name, money.Format(m.Price*int64(ln.Qty), rec.Currency))
		}
	}
	y = dash(doc, y+1)
	y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, "Subtotal", money.Format(rec.Subtotal, rec.Currency))
	if rec.Discount > 0 {
		label := "Coupon"
		if rec.CouponLabel != "" {
			label = rec.CouponLabel
		}
		y = pair(doc, y, "MonoBold", 9, blueR, blueG, blueB, label, "−"+money.Format(rec.Discount, rec.Currency))
	}
	rate := rec.ServiceBps / 100
	y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, fmt.Sprintf("Service charge %d%%", rate), money.Format(rec.ServiceCharge, rec.Currency))
	taxLabel := rec.TaxLabel
	if taxLabel == "" {
		taxLabel = "Tax"
	}
	y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, taxLabel, money.Format(rec.Tax, rec.Currency))
	if rec.DeliveryFee > 0 {
		y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, "Delivery", money.Format(rec.DeliveryFee, rec.Currency))
	}
	if rec.Tip > 0 {
		y = pair(doc, y, "Mono", 9, midnightR, midnightG, midnightB, "Tip", money.Format(rec.Tip, rec.Currency))
	}
	doc.SetDrawColor(midnightR, midnightG, midnightB)
	doc.SetLineWidth(0.6)
	doc.Line(8, y+1, 84, y+1)
	y += 3
	y = pair(doc, y, "Jakarta", 13, midnightR, midnightG, midnightB, "Total", money.Format(rec.Total, rec.Currency))
	doc.SetFont("Inter", "", 8)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.SetXY(8, y)
	doc.CellFormat(76, 4, payLabel(rec.PaymentMethod), "", 0, "L", false, 0, "")
	y += 8

	if rec.CouponCode != "" {
		doc.SetFillColor(limeR, limeG, limeB)
		doc.RoundedRect(8, y, 76, 36, 3, "F", "1234")
		if rec.VerifyURL != "" || rec.CouponCode != "" {
			target := rec.CouponCode
			png, err := pngBytes(target, 256)
			if err == nil {
				doc.RegisterImageOptionsReader("couponqr", fpdf.ImageOptions{ImageType: "PNG"}, bytes.NewReader(png))
				doc.ImageOptions("couponqr", 12, y+4, 28, 28, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
			}
		}
		name := rec.GuestName
		if name == "" {
			name = "there"
		}
		doc.SetFont("Jakarta", "", 11)
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.SetXY(42, y+5)
		doc.CellFormat(40, 5, "Thanks, "+name+".", "", 0, "L", false, 0, "")
		doc.SetFont("Inter", "", 7.5)
		doc.SetXY(42, y+11)
		doc.MultiCell(40, 3.4, "Your next-visit coupon is below. Show it on your next visit.", "", "L", false)
		doc.SetFont("MonoBold", "", 9)
		doc.SetXY(42, y+26)
		doc.CellFormat(40, 4, rec.CouponCode, "", 0, "L", false, 0, "")
		y += 40
	}

	if rec.VerifyURL != "" {
		png, err := pngBytes(rec.VerifyURL, 200)
		if err == nil {
			doc.RegisterImageOptionsReader("verifyqr", fpdf.ImageOptions{ImageType: "PNG"}, bytes.NewReader(png))
			doc.ImageOptions("verifyqr", 8, y, 16, 16, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
			doc.SetFont("Inter", "", 7)
			doc.SetTextColor(slateR, slateG, slateB)
			doc.SetXY(26, y+4)
			doc.MultiCell(58, 3.2, "Scan to confirm this receipt is genuine.", "", "L", false)
			y += 18
		}
	}

	doc.SetFont("Inter", "", 7)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.SetXY(8, y+2)
	doc.CellFormat(76, 4, "Thanks for dining at "+rec.RestaurantName+".", "", 0, "C", false, 0, "")

	if doc.Error() != nil {
		return nil, doc.Error()
	}
	var buf bytes.Buffer
	if err := doc.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// restaurantLogo draws the logo centred in a 14 mm tall band at the top,
// no wider than 60 mm. Supports PNG, JPEG, and WebP (transcoded for fpdf).
func restaurantLogo(doc *fpdf.Fpdf, logo []byte) bool {
	imgBytes, kind, ok := media.ForPDF(logo)
	if !ok {
		return false
	}
	info := doc.RegisterImageOptionsReader("restaurant-logo", fpdf.ImageOptions{ImageType: kind}, bytes.NewReader(imgBytes))
	if doc.Err() || info == nil || info.Height() == 0 {
		doc.ClearError()
		return false
	}
	h := 14.0
	w := h * info.Width() / info.Height()
	if w > 60 {
		w, h = 60, 60*info.Height()/info.Width()
	}
	doc.ImageOptions("restaurant-logo", (92-w)/2, 8+(14-h)/2, w, h, false, fpdf.ImageOptions{ImageType: kind}, 0, "")
	return true
}

// contactLines splits phone, email, and website into concise centered lines.
func contactLines(rec model.Receipt) []string {
	first := []string{}
	if rec.Phone != "" {
		first = append(first, rec.Phone)
	}
	if rec.ContactEmail != "" {
		first = append(first, trim(rec.ContactEmail, 36))
	}
	out := []string{}
	if len(first) > 0 {
		joined := strings.Join(first, " · ")
		if len([]rune(joined)) <= 44 {
			out = append(out, joined)
		} else {
			out = append(out, first...)
		}
	}
	if rec.Website != "" {
		site := strings.TrimPrefix(strings.TrimPrefix(rec.Website, "https://"), "http://")
		out = append(out, strings.TrimSuffix(trim(site, 42), "/"))
	}
	return out
}

func payLabel(method string) string {
	switch method {
	case "counter":
		return "Paid at the counter"
	case "mobile_money":
		return "Paid with mobile money"
	case "card":
		return "Paid at table"
	default:
		if method == "" {
			return "Paid"
		}
		return "Paid at table"
	}
}

func dash(doc *fpdf.Fpdf, y float64) float64 {
	doc.SetDrawColor(mistR, mistG, mistB)
	doc.SetDashPattern([]float64{0.8, 0.8}, 0)
	doc.SetLineWidth(0.3)
	doc.Line(8, y, 84, y)
	doc.SetDashPattern([]float64{}, 0)
	return y + 4
}

func pair(doc *fpdf.Fpdf, y float64, family string, size float64, r, g, b int, left, right string) float64 {
	doc.SetTextColor(r, g, b)
	doc.SetFont(family, "", size)
	doc.SetXY(8, y)
	doc.CellFormat(40, size*0.45+2, trim(left, 24), "", 0, "L", false, 0, "")
	// Amounts use Inter so currency signs such as GH₵ are present. Mono does not include them.
	rightFamily := "Inter"
	if family == "Jakarta" || family == "MonoBold" {
		rightFamily = "InterBold"
	}
	doc.SetFont(rightFamily, "", size)
	doc.SetXY(8, y)
	doc.CellFormat(76, size*0.45+2, right, "", 0, "R", false, 0, "")
	return y + size*0.55 + 2.2
}

func trim(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n-1]) + "…"
}

// RenderTableCard is the dark table QR card: Midnight ground, white type, one lime word.
func RenderTableCard(fontDir, brandDir, tableLabel, url string) ([]byte, error) {
	doc := fpdf.NewCustom(&fpdf.InitType{
		OrientationStr: "P",
		UnitStr:        "mm",
		Size:           fpdf.SizeType{Wd: 80, Ht: 110},
	})
	doc.SetMargins(0, 0, 0)
	doc.SetAutoPageBreak(false, 0)
	doc.SetFontLocation("")
	if err := loadFonts(doc, fontDir); err != nil {
		return nil, err
	}
	doc.AddPage()
	doc.SetFillColor(midnightR, midnightG, midnightB)
	doc.Rect(0, 0, 80, 110, "F")
	png, err := pngBytes(url, 512)
	if err != nil {
		return nil, err
	}
	doc.RegisterImageOptionsReader("tableqr", fpdf.ImageOptions{ImageType: "PNG"}, bytes.NewReader(png))
	doc.SetFillColor(255, 255, 255)
	doc.RoundedRect(18, 12, 44, 44, 2, "F", "1234")
	doc.ImageOptions("tableqr", 20, 14, 40, 40, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")

	doc.SetFont("Jakarta", "", 16)
	doc.SetTextColor(255, 255, 255)
	doc.SetXY(8, 62)
	doc.CellFormat(64, 7, "Scan. Order.", "", 0, "C", false, 0, "")

	doc.SetFillColor(limeR, limeG, limeB)
	doc.RoundedRect(24, 72, 32, 10, 2, "F", "1234")
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.SetXY(24, 74)
	doc.CellFormat(32, 6, "Nibbl.", "", 0, "C", false, 0, "")

	doc.SetFont("MonoBold", "", 9)
	doc.SetTextColor(255, 255, 255)
	doc.SetXY(8, 86)
	doc.CellFormat(64, 5, strings.ToUpper(tableLabel), "", 0, "C", false, 0, "")
	doc.SetFont("Inter", "", 8)
	doc.SetTextColor(220, 228, 238)
	doc.SetXY(8, 92)
	doc.CellFormat(64, 4, "No app. No account.", "", 0, "C", false, 0, "")

	logo := filepath.Join(brandDir, "nibbl-logo-horizontal-on-dark-800w.png")
	if _, err := os.Stat(logo); err == nil {
		doc.ImageOptions(logo, 22, 99, 36, 0, false, fpdf.ImageOptions{ImageType: "PNG"}, 0, "")
	}
	if doc.Error() != nil {
		return nil, doc.Error()
	}
	var buf bytes.Buffer
	if err := doc.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// RenderStatement is a sales statement for a date range.
func RenderStatement(fontDir, name, from, to, currency string, rows []StatementRow, totals StatementRow) ([]byte, error) {
	doc := fpdf.New("P", "mm", "A4", "")
	doc.SetMargins(14, 14, 14)
	doc.SetAutoPageBreak(true, 16)
	doc.SetFontLocation("")
	if err := loadFonts(doc, fontDir); err != nil {
		return nil, err
	}
	doc.AddPage()
	doc.SetFont("Jakarta", "", 18)
	doc.SetTextColor(midnightR, midnightG, midnightB)
	doc.CellFormat(0, 8, name, "", 1, "L", false, 0, "")
	doc.SetFont("Inter", "", 10)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.CellFormat(0, 6, "Sales statement  ·  "+from+" to "+to, "", 1, "L", false, 0, "")
	doc.Ln(4)
	header := func() {
		doc.SetFillColor(mistR, mistG, mistB)
		doc.SetFont("MonoBold", "", 8)
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.CellFormat(30, 7, "Receipt", "0", 0, "L", true, 0, "")
		doc.CellFormat(24, 7, "When", "0", 0, "L", true, 0, "")
		doc.CellFormat(18, 7, "Table", "0", 0, "L", true, 0, "")
		doc.CellFormat(22, 7, "Method", "0", 0, "L", true, 0, "")
		doc.CellFormat(20, 7, "Discount", "0", 0, "R", true, 0, "")
		doc.CellFormat(20, 7, "Tip", "0", 0, "R", true, 0, "")
		doc.CellFormat(22, 7, "Refunded", "0", 0, "R", true, 0, "")
		doc.CellFormat(26, 7, "Total", "0", 1, "R", true, 0, "")
	}
	header()
	doc.SetFont("Mono", "", 8)
	for _, row := range rows {
		if doc.GetY() > 270 {
			doc.AddPage()
			header()
			doc.SetFont("Mono", "", 8)
		}
		doc.SetTextColor(midnightR, midnightG, midnightB)
		doc.SetFont("Mono", "", 8)
		doc.CellFormat(30, 6, row.Number, "0", 0, "L", false, 0, "")
		doc.CellFormat(24, 6, row.When, "0", 0, "L", false, 0, "")
		doc.CellFormat(18, 6, trim(row.Table, 10), "0", 0, "L", false, 0, "")
		doc.SetFont("Mono", "", 8)
		doc.CellFormat(22, 6, trim(row.Method, 12), "0", 0, "L", false, 0, "")
		doc.SetFont("Inter", "", 8)
		doc.CellFormat(20, 6, money.Format(row.Discount, currency), "0", 0, "R", false, 0, "")
		doc.CellFormat(20, 6, money.Format(row.Tip, currency), "0", 0, "R", false, 0, "")
		refunded := ""
		if row.Refunded > 0 {
			refunded = "−" + money.Format(row.Refunded, currency)
		}
		doc.CellFormat(22, 6, refunded, "0", 0, "R", false, 0, "")
		doc.CellFormat(26, 6, money.Format(row.Total, currency), "0", 1, "R", false, 0, "")
	}
	doc.Ln(3)
	doc.SetFont("Jakarta", "", 12)
	doc.CellFormat(0, 8, "Total  "+money.Format(totals.Total, currency), "", 1, "R", false, 0, "")
	if totals.Refunded > 0 {
		doc.SetFont("Inter", "", 10)
		doc.CellFormat(0, 6, "Refunded  −"+money.Format(totals.Refunded, currency)+"   ·   After refunds  "+money.Format(totals.Total-totals.Refunded, currency), "", 1, "R", false, 0, "")
	}
	doc.SetFont("Inter", "", 9)
	doc.SetTextColor(slateR, slateG, slateB)
	doc.CellFormat(0, 5, fmt.Sprintf("%d receipts  ·  tips %s  ·  discounts %s", len(rows), money.Format(totals.Tip, currency), money.Format(totals.Discount, currency)), "", 1, "R", false, 0, "")
	if doc.Error() != nil {
		return nil, doc.Error()
	}
	var buf bytes.Buffer
	if err := doc.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

type StatementRow struct {
	Number   string
	When     string
	Table    string
	Method   string
	Discount int64
	Tip      int64
	Refunded int64
	Total    int64
}

// QRPng returns a PNG of a code, used for table QR downloads.
func QRPng(content string) ([]byte, error) {
	return pngBytes(content, 512)
}
