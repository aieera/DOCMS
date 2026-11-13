package pades

import (
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"sort"
	"strings"
	"testing"
	"time"
)

// A wrong "intact" is the worst failure this package can have, and the
// attacker may author the document the victim signs. So these tests work from
// what a reader does, not from what the checker happens to look at: a reader
// starts at the last startxref, follows /Prev and /XRefStm, and goes where the
// entries send it. PDF.js reads neither an object stream's /Type nor a
// cross-reference stream's, and tolerates bare keywords and comments that this
// package's lexer does not.

// rawPDF writes a document by hand, so a test controls every byte.
type rawPDF struct {
	bytes.Buffer
	offs map[int]int
}

func newRawPDF() *rawPDF {
	p := &rawPDF{offs: map[int]int{}}
	p.WriteString("%PDF-1.5\n")
	return p
}

func (p *rawPDF) obj(n int, body string) {
	p.offs[n] = p.Len()
	fmt.Fprintf(p, "%d 0 obj\n%s\nendobj\n", n, body)
}

// table writes a classic cross-reference section over every object written so
// far and returns its offset. trailer is the inside of the trailer dict.
func (p *rawPDF) table(trailer string) int {
	at := p.Len()
	nums := make([]int, 0, len(p.offs))
	for n := range p.offs {
		nums = append(nums, n)
	}
	sort.Ints(nums)
	p.WriteString("xref\n0 1\n0000000000 65535 f \n")
	for _, n := range nums {
		fmt.Fprintf(p, "%d 1\n%010d 00000 n \n", n, p.offs[n])
	}
	fmt.Fprintf(p, "trailer\n<< %s >>\n", trailer)
	return at
}

// finish writes the startxref and returns the document.
func (p *rawPDF) finish(at int) []byte {
	fmt.Fprintf(p, "startxref\n%d\n%%%%EOF\n", at)
	return p.Bytes()
}

type stmMember struct {
	num  int
	body string
}

// objStm writes object stream num; dict is what stands before its /N.
func (p *rawPDF) objStm(t *testing.T, num int, dict string, members []stmMember) {
	t.Helper()
	var head, body strings.Builder
	for _, m := range members {
		fmt.Fprintf(&head, "%d %d ", m.num, body.Len())
		body.WriteString(m.body + "\n")
	}
	stm := deflate(t, []byte(head.String()+"\n"+body.String()))
	p.obj(num, fmt.Sprintf("<< %s /N %d /First %d /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream",
		dict, len(members), head.Len()+1, len(stm), stm))
}

// xrefStream writes cross-reference stream num and returns its offset. dict
// is what stands before its /Size; the stream's own entry is added.
func (p *rawPDF) xrefStream(t *testing.T, num int, dict string, rows []xsRow) int {
	t.Helper()
	at := p.Len()
	rows = append(append([]xsRow{}, rows...), xsRow{num: num, kind: 1, a: at})
	sort.Slice(rows, func(i, j int) bool { return rows[i].num < rows[j].num })
	var raw bytes.Buffer
	index := make([]string, 0, len(rows))
	for _, r := range rows {
		raw.WriteByte(byte(r.kind))
		_ = binary.Write(&raw, binary.BigEndian, uint32(r.a)) // #nosec G115 -- test offsets
		_ = binary.Write(&raw, binary.BigEndian, uint16(r.b)) // #nosec G115 -- test indexes
		index = append(index, fmt.Sprintf("%d 1", r.num))
	}
	body := deflate(t, raw.Bytes())
	p.obj(num, fmt.Sprintf("<< %s /Size %d /W [%d %d %d] /Index [%s] /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream",
		dict, num+1, xsW0, xsW1, xsW2, strings.Join(index, " "), len(body), body))
	return at
}

const (
	testCatalog = "<< /Type /Catalog /Pages 2 0 R >>"
	testPages   = "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"
	testFont    = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
	testContent = "<< /Length 5 >>\nstream\nHELLO\nendstream"
)

func testPage(contents string) string {
	return "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents " + contents + " /Resources << /Font << /F1 5 0 R >> >> >>"
}

// compressedDoc has the page in an object stream. How its compressed entries
// are reached is the point of each test.
type compressedDoc struct {
	stm     string // dict of object stream 6; "" is /Type /ObjStm
	xref    string // dict of xref stream 7; "" is /Type /XRef /Root 1 0 R
	reached string // "": startxref; hybrid: /XRefStm; prev: /Prev only
}

func (d compressedDoc) build(t *testing.T) []byte {
	t.Helper()
	stm, xref := d.stm, d.xref
	if stm == "" {
		stm = "/Type /ObjStm"
	}
	if xref == "" {
		xref = "/Type /XRef /Root 1 0 R"
	}
	p := newRawPDF()
	p.obj(4, testContent)
	members := []stmMember{{1, testCatalog}, {2, testPages}, {3, testPage("4 0 R")}, {5, testFont}}
	p.objStm(t, 6, stm, members)
	rows := make([]xsRow, 0, 2+len(members))
	rows = append(rows, xsRow{num: 4, kind: 1, a: p.offs[4]}, xsRow{num: 6, kind: 1, a: p.offs[6]})
	for i, m := range members {
		rows = append(rows, xsRow{num: m.num, kind: 2, a: 6, b: i})
	}
	at := p.xrefStream(t, 7, xref, rows)
	switch d.reached {
	case "hybrid":
		return p.finish(p.table(fmt.Sprintf("/Size 8 /Root 1 0 R /XRefStm %d", at)))
	case "prev":
		return p.finish(p.table(fmt.Sprintf("/Size 8 /Root 1 0 R /Prev %d", at)))
	}
	return p.finish(at)
}

func rewrittenPage() map[int]string {
	return map[int]string{
		3:  testPage("30 0 R"),
		30: "<< /Length 6 >>\nstream\nFORGED\nendstream",
	}
}

func refused(t *testing.T, base, pdf []byte) {
	t.Helper()
	if err := laterCheck(t, base, pdf); err == nil {
		t.Fatal("update accepted")
	} else {
		t.Log(err)
	}
}

// Every shape below keeps its page where the checker cannot see it, so an
// update can pass off a rewritten page as a new object. The control is the
// same attack on a well-formed document.
func TestSignedXref_HiddenObjectStream(t *testing.T) {
	for name, dict := range map[string]string{
		"control: plain object stream": "/Type /ObjStm",
		"indirect /Type":               "/Type 8 0 R",
		"no /Type":                     "/Producer (x)",
		"bare keyword in the dict":     "/Type /ObjStm /Note bare",
		"dict over 1 MiB":              "/Pad (" + strings.Repeat("x", maxDictWalk) + ") /Type /ObjStm",
	} {
		t.Run(name, func(t *testing.T) {
			base := compressedDoc{stm: dict}.build(t)
			refused(t, base, appendIncrement(base, rewrittenPage(), "", "1 0 R"))
		})
	}
}

// The rule that every compressed entry resolves is worth nothing if the
// entries are not read: the stream that holds them can be hidden the same way.
func TestSignedXref_HiddenCrossReference(t *testing.T) {
	const hidden = "/Type 8 0 R"
	for name, d := range map[string]compressedDoc{
		"xref stream with an indirect /Type": {stm: hidden, xref: "/Type 9 0 R /Root 1 0 R"},
		"xref stream with no /Type":          {stm: hidden, xref: "/Root 1 0 R"},
		"bare keyword in the xref stream":    {stm: hidden, xref: "/Type /XRef /Root 1 0 R /Note bare"},
		"hybrid: only /XRefStm names it":     {stm: hidden, reached: "hybrid"},
		"hybrid: unreadable /XRefStm":        {stm: hidden, reached: "hybrid", xref: "/Type 9 0 R"},
		"only /Prev reaches it":              {stm: hidden, reached: "prev"},
		"only /Prev reaches it, unreadable":  {stm: hidden, reached: "prev", xref: "/Type 9 0 R"},
	} {
		t.Run(name, func(t *testing.T) {
			base := d.build(t)
			refused(t, base, appendIncrement(base, rewrittenPage(), "", "1 0 R"))
		})
	}
}

// Each reachable shape is legal when nothing is hidden.
func TestSignedXref_CompressedShapesStayAllowed(t *testing.T) {
	for _, reached := range []string{"", "hybrid", "prev"} {
		t.Run("reached by "+reached, func(t *testing.T) {
			base := compressedDoc{reached: reached}.build(t)
			if err := laterCheck(t, base, appendIncrement(base, dssOnly(nil), "", "1 0 R")); err != nil {
				t.Fatalf("a DSS-only update must pass: %v", err)
			}
		})
	}
}

// Word writes the compressed objects as free in the full table, and lists them
// again in the stream a last, empty section names. A reader looks in that
// stream before /Prev, so the free entries lose.
func TestSignedXref_WordHybridStaysAllowed(t *testing.T) {
	p := newRawPDF()
	p.obj(4, testContent)
	members := []stmMember{{1, testCatalog}, {2, testPages}, {3, testPage("4 0 R")}, {5, testFont}}
	p.objStm(t, 6, "/Type /ObjStm", members)
	rows := make([]xsRow, 0, len(members))
	for i, m := range members {
		rows = append(rows, xsRow{num: m.num, kind: 2, a: 6, b: i})
	}
	stm := p.xrefStream(t, 7, "/Type /XRef", rows)

	full := p.Len()
	p.WriteString("xref\n0 8\n0000000000 65535 f \n")
	for n := 1; n < 8; n++ {
		if at, inTable := p.offs[n]; inTable {
			fmt.Fprintf(p, "%010d 00000 n \n", at)
		} else {
			p.WriteString("0000000000 00000 f \n")
		}
	}
	p.WriteString("trailer\n<< /Size 8 /Root 1 0 R >>\n")
	fmt.Fprintf(p, "startxref\n%d\n%%%%EOF\n", full)
	last := p.Len()
	fmt.Fprintf(p, "xref\n0 0\ntrailer\n<< /Size 8 /Root 1 0 R /Prev %d /XRefStm %d >>\n", full, stm)
	base := p.finish(last)

	if err := laterCheck(t, base, appendIncrement(base, dssOnly(nil), "", "1 0 R")); err != nil {
		t.Fatalf("a DSS-only update must pass: %v", err)
	}
	refused(t, base, appendIncrement(base, rewrittenPage(), "", "1 0 R"))
}

// A linearized file opens with the first-page section, whose startxref is 0,
// and ends with a startxref that points back at it. The last startxref is
// still the one a reader takes.
func TestSignedXref_LinearizedShapeStaysAllowed(t *testing.T) {
	build := func(firstAt, mainAt int) (*rawPDF, int, int) {
		p := newRawPDF()
		first := p.Len()
		// The first-page section lists objects written after it.
		fmt.Fprintf(p, "xref\n1 1\n%010d 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R /Prev %010d >>\nstartxref\n0\n%%%%EOF\n", firstAt, mainAt)
		p.obj(1, testCatalog)
		p.obj(2, testPages)
		p.obj(3, testPage("4 0 R"))
		p.obj(4, testContent)
		p.obj(5, testFont)
		main := p.Len()
		p.WriteString("xref\n0 1\n0000000000 65535 f \n")
		for n := 2; n <= 5; n++ {
			fmt.Fprintf(p, "%d 1\n%010d 00000 n \n", n, p.offs[n])
		}
		p.WriteString("trailer\n<< /Size 6 >>\n")
		return p, first, main
	}
	p, _, main := build(0, 0)
	p, first, _ := build(p.offs[1], main)
	base := p.finish(first)

	if err := laterCheck(t, base, appendIncrement(base, dssOnly(nil), "", "1 0 R")); err != nil {
		t.Fatalf("a DSS-only update must pass: %v", err)
	}
	refused(t, base, appendIncrement(base, rewrittenPage(), "", "1 0 R"))
}

// The catalog in force is the one the trailer names. A regex over the signed
// bytes finds whatever text the author left there, and the update then swaps
// the document for a catalog already inside the signed range, adding nothing.
func TestSignedXref_RootIsTheOneTheTrailerNames(t *testing.T) {
	p := newRawPDF()
	p.obj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	p.obj(2, "<< /Type /Pages /Kids [] /Count 0 >>")
	p.obj(7, "<< /Type /Catalog /Pages 8 0 R >>")
	p.obj(8, "<< /Type /Pages /Kids [9 0 R] /Count 1 >>")
	p.obj(9, "<< /Type /Page /Parent 8 0 R /MediaBox [0 0 595 842] >>")
	base := p.finish(p.table("/Size 10 /R#6Fot 7 0 R /Note (/Root 1 0 R)"))
	refused(t, base, appendIncrement(base, map[int]string{20: "<< /Type /Thing >>"}, "", "1 0 R"))
}

// The same trick without object streams: an object whose header the scan does
// not recognize is as hidden as a compressed one.
func TestSignedXref_HiddenPlainObject(t *testing.T) {
	p := newRawPDF()
	p.obj(1, testCatalog)
	hide := func(n int, body string) {
		p.offs[n] = p.Len()
		fmt.Fprintf(p, "%d 0 %%x\nobj\n%s\nendobj\n", n, body)
	}
	hide(2, testPages)
	hide(3, testPage("4 0 R"))
	p.obj(4, testContent)
	p.obj(5, testFont)
	base := p.finish(p.table("/Size 6 /Root 1 0 R"))
	refused(t, base, appendIncrement(base, rewrittenPage(), "", "1 0 R"))
}

// What the signer saw is the definition the xref names. Comparing the update
// with the last one in the file lets a decoy page, sitting unused in the
// signed bytes, be switched in by "re-emitting" it.
func TestSignedXref_UpdateIsComparedWithTheDefinitionInForce(t *testing.T) {
	const decoy = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R >>"
	t.Run("plain object defined twice", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(2, testPages)
		p.obj(3, testPage("4 0 R"))
		inForce := p.offs[3]
		p.obj(3, decoy)
		p.offs[3] = inForce
		p.obj(4, testContent)
		p.obj(5, testFont)
		p.obj(6, "<< /Length 6 >>\nstream\nFORGED\nendstream")
		base := p.finish(p.table("/Size 7 /Root 1 0 R"))
		refused(t, base, appendIncrement(base, map[int]string{3: decoy}, "", "1 0 R"))
	})
	t.Run("object listed by a stream under another index", func(t *testing.T) {
		p := newRawPDF()
		p.obj(4, testContent)
		p.obj(6, "<< /Length 6 >>\nstream\nFORGED\nendstream")
		// The table says member 2 is object 3, the xref says it is member 4.
		// A reader takes the place the xref gives and ignores the number.
		members := []stmMember{{1, testCatalog}, {2, testPages}, {3, decoy}, {5, testFont}, {9, testPage("4 0 R")}}
		p.objStm(t, 8, "/Type /ObjStm", members)
		rows := make([]xsRow, 0, 3+len(members))
		rows = append(rows, xsRow{num: 4, kind: 1, a: p.offs[4]}, xsRow{num: 6, kind: 1, a: p.offs[6]}, xsRow{num: 8, kind: 1, a: p.offs[8]})
		for i, m := range members {
			if m.num == 3 {
				i = 4
			}
			rows = append(rows, xsRow{num: m.num, kind: 2, a: 8, b: i})
		}
		base := p.finish(p.xrefStream(t, 10, "/Type /XRef /Root 1 0 R", rows))
		refused(t, base, appendIncrement(base, map[int]string{3: decoy}, "", "1 0 R"))
	})
	t.Run("object held by two streams", func(t *testing.T) {
		p := newRawPDF()
		p.obj(4, testContent)
		p.obj(6, "<< /Length 6 >>\nstream\nFORGED\nendstream")
		members := []stmMember{{1, testCatalog}, {2, testPages}, {3, testPage("4 0 R")}, {5, testFont}}
		p.objStm(t, 8, "/Type /ObjStm", members)
		p.objStm(t, 9, "/Type /ObjStm", []stmMember{{3, decoy}})
		rows := make([]xsRow, 0, 4+len(members))
		rows = append(rows, xsRow{num: 4, kind: 1, a: p.offs[4]}, xsRow{num: 6, kind: 1, a: p.offs[6]}, xsRow{num: 8, kind: 1, a: p.offs[8]}, xsRow{num: 9, kind: 1, a: p.offs[9]})
		for i, m := range members {
			rows = append(rows, xsRow{num: m.num, kind: 2, a: 8, b: i})
		}
		base := p.finish(p.xrefStream(t, 10, "/Type /XRef /Root 1 0 R", rows))
		refused(t, base, appendIncrement(base, map[int]string{3: decoy}, "", "1 0 R"))
	})
}

// A comment may stand between a stream's dict and its keyword. A checker that
// reads a plain dict there compares dict keys only, and the body changes.
func TestSignedXref_StreamBehindACommentIsAStream(t *testing.T) {
	p := newRawPDF()
	p.obj(1, testCatalog)
	p.obj(2, testPages)
	p.obj(3, testPage("4 0 R"))
	p.obj(4, "<< /Type /Page /Length 5 >> %c\nstream\nHELLO\nendstream")
	p.obj(5, testFont)
	base := p.finish(p.table("/Size 6 /Root 1 0 R"))
	refused(t, base, appendIncrement(base, map[int]string{
		4: "<< /Type /Page /Length 5 /Annots [] >> %c\nstream\nFORGE\nendstream",
	}, "", "1 0 R"))
}

// PDF.js cuts each member at the next one's offset, and other readers do not,
// so a member that runs past it means two things. Here the viewer's page stops
// at /Contents 4 0 R and the rest of the dict is only what this reader saw.
func TestSignedXref_ObjectStreamMembersMayNotOverlap(t *testing.T) {
	p := newRawPDF()
	p.obj(4, testContent)
	p.obj(9, "<< /Length 6 >>\nstream\nFORGED\nendstream")
	const seen = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
	const page = seen + "/Contents 9 0 R >>"
	bodies := []string{testCatalog, testPages, page, testFont}
	offs := []int{0, len(testCatalog) + 1, len(testCatalog) + len(testPages) + 2, 0}
	offs[3] = offs[2] + len(seen) // inside the page
	var head strings.Builder
	for i, n := range []int{1, 2, 3, 5} {
		fmt.Fprintf(&head, "%d %d ", n, offs[i])
	}
	stm := deflate(t, []byte(head.String()+"\n"+strings.Join(bodies[:3], "\n")))
	p.obj(6, fmt.Sprintf("<< /Type /ObjStm /N 4 /First %d /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream", head.Len()+1, len(stm), stm))
	rows := make([]xsRow, 0, 6)
	rows = append(rows, xsRow{num: 4, kind: 1, a: p.offs[4]}, xsRow{num: 9, kind: 1, a: p.offs[9]}, xsRow{num: 6, kind: 1, a: p.offs[6]})
	for i, n := range []int{1, 2, 3} {
		rows = append(rows, xsRow{num: n, kind: 2, a: 6, b: i})
	}
	base := p.finish(p.xrefStream(t, 7, "/Type /XRef /Root 1 0 R", rows))
	refused(t, base, appendIncrement(base, map[int]string{3: page}, "", "1 0 R"))
}

// A number the signed revision references is not new, and an object this
// reader cannot parse may be what references it: a reader skips the bare
// keyword, shows the page tree's empty slot at signing, and fills it after.
func TestSignedXref_UnreadableObjectInForceFailsClosed(t *testing.T) {
	const pages = "<< /Type /Pages /Note bare /Kids [3 0 R] /Count 1 >>"
	page := map[int]string{3: testPage("4 0 R")}
	t.Run("plain", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(2, pages)
		p.obj(4, testContent)
		base := p.finish(p.table("/Size 5 /Root 1 0 R"))
		refused(t, base, appendIncrement(base, page, "", "1 0 R"))
	})
	t.Run("compressed", func(t *testing.T) {
		p := newRawPDF()
		p.obj(4, testContent)
		members := []stmMember{{1, testCatalog}, {2, pages}}
		p.objStm(t, 6, "/Type /ObjStm", members)
		rows := make([]xsRow, 0, 2+len(members))
		rows = append(rows, xsRow{num: 4, kind: 1, a: p.offs[4]}, xsRow{num: 6, kind: 1, a: p.offs[6]})
		for i, m := range members {
			rows = append(rows, xsRow{num: m.num, kind: 2, a: 6, b: i})
		}
		base := p.finish(p.xrefStream(t, 7, "/Type /XRef /Root 1 0 R", rows))
		refused(t, base, appendIncrement(base, page, "", "1 0 R"))
	})
	t.Run("a signed revision with no cross-reference at all", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(2, testPages)
		p.WriteString("trailer\n<< /Size 3 /Root 1 0 R >>\n")
		base := p.finish(0)
		refused(t, base, appendIncrement(base, dssOnly(nil), "", "1 0 R"))
	})
}

var forgedDocument = map[int]string{
	900: "<< /Type /Catalog /Pages 901 0 R >>",
	901: "<< /Type /Pages /Kids [902 0 R] /Count 1 >>",
	902: "<< /Type /Page /Parent 901 0 R /MediaBox [0 0 595 842] /Contents 903 0 R >>",
	903: "<< /Length 6 >>\nstream\nFORGED\nendstream",
}

// inLastTrailer rewrites the last occurrence of old. A trailer stands after
// its xref table, so no offset moves.
func inLastTrailer(t *testing.T, pdf []byte, old, repl string) []byte {
	t.Helper()
	i := bytes.LastIndex(pdf, []byte(old))
	if i < 0 {
		t.Fatalf("%q not in the file", old)
	}
	return append(append(bytes.Clone(pdf[:i]), repl...), pdf[i+len(old):]...)
}

// No control of the signed revision is needed for any of these: they are
// updates to a document nobody tampered with.
func TestVerify_LaterTrailerReplacesTheCatalog(t *testing.T) {
	for _, name := range []string{"qa-sealed-2sig.pdf", "ceremony-3sig.pdf", "objstm-2sig.pdf", "hybrid-2sig.pdf", "annots-indirect-2sig.pdf"} {
		t.Run(name, func(t *testing.T) {
			pdf := appendIncrement(readFixture(t, name), forgedDocument, "", "1 0 R")
			requireTampered(t, inLastTrailer(t, pdf, "/Root 1 0 R", "/R#6Fot 900 0 R"))
		})
	}
}

func startxrefs(t *testing.T, pdf []byte) []int {
	t.Helper()
	matches := startxrefTestRE.FindAllSubmatch(pdf, -1)
	out := make([]int, 0, len(matches))
	for _, m := range matches {
		var n int
		if _, err := fmt.Sscanf(string(m[1]), "%d", &n); err != nil {
			t.Fatal(err)
		}
		out = append(out, n)
	}
	return out
}

func TestVerify_LaterTrailerIsParsed(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	offs := startxrefs(t, ceremony)
	last, older := offs[len(offs)-1], offs[len(offs)-2]
	update := appendIncrement(ceremony, map[int]string{18: "<< /Type /Thing >>"}, "", "1 0 R")
	prev := fmt.Sprintf("/Prev %d", last)
	for name, pdf := range map[string][]byte{
		"/Prev skips a signed revision":  inLastTrailer(t, update, prev, fmt.Sprintf("/Prev %d", older)),
		"/Prev missing":                  inLastTrailer(t, update, prev, ""),
		"/Prev is not a number":          inLastTrailer(t, update, prev, fmt.Sprintf("/Prev %d 0 R", last)),
		"/Prev past the end of the file": inLastTrailer(t, update, prev, "/Prev 2000000000"),
		"no /Root":                       inLastTrailer(t, update, "/Root 1 0 R", ""),
		"direct /Root":                   inLastTrailer(t, update, "/Root 1 0 R", "/Root << /Type /Catalog >>"),
		"plain /XRefStm":                 inLastTrailer(t, update, "/Root 1 0 R", "/Root 1 0 R /XRefStm 9"),
		"/XRefStm behind an escape":      inLastTrailer(t, update, "/Root 1 0 R", "/Root 1 0 R /XRef#53tm 9"),
		"/Encrypt behind an escape":      inLastTrailer(t, update, "/Root 1 0 R", "/Root 1 0 R /Encr#79pt 18 0 R"),
		"/Size shrinks":                  inLastTrailer(t, update, "/Size 19", "/Size 3"),
		"trailer does not parse":         inLastTrailer(t, update, "/Root 1 0 R", "/Root 1 0 R /Note bare"),
		"a dict this lexer cannot end":   inLastTrailer(t, update, "/Root 1 0 R", "/Root 1 0 R /Note (unterminated"),
	} {
		t.Run(name, func(t *testing.T) { requireTampered(t, pdf) })
	}
	requireAllTamperEvident(t, validate(t, update))
}

func TestVerify_LaterStartxrefFollowsTheChain(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	offs := startxrefs(t, ceremony)
	last := offs[len(offs)-1]
	update := appendIncrement(ceremony, map[int]string{18: "<< /Type /Thing >>"}, "", "1 0 R")
	after := startxrefs(t, update)
	end := after[len(after)-1]
	strayStream := "BT (trailer << /R#6Fot 900 0 R >>) Tj ET"
	stray := fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(strayStream), strayStream)

	for name, pdf := range map[string][]byte{
		"startxref rolls back to the signed revision": inLastTrailer(t, update,
			fmt.Sprintf("startxref\n%d", end), fmt.Sprintf("startxref\n%d", last)),
		"section repeated by a second startxref": append(bytes.Clone(update), fmt.Sprintf("startxref\n%d\n%%%%EOF\n", end)...),
		"startxref behind a comment": append(bytes.Clone(update),
			fmt.Sprintf("xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 19 /Root 1 0 R /Prev %d >>\nstartxref %%c\n%d\n%%%%EOF\n", end, len(update))...),
		"section no startxref reaches": appendIncrement(append(bytes.Clone(update),
			fmt.Sprintf("xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 19 /Root 1 0 R /Prev %d >>\n", end)...),
			map[int]string{19: "<< /Type /Thing >>"}, "", "1 0 R"),
		"stray trailer a recovering reader would use": appendIncrement(ceremony, map[int]string{18: stray}, "", "1 0 R"),
	} {
		t.Run(name, func(t *testing.T) { requireTampered(t, pdf) })
	}

	t.Run("second update skips the first", func(t *testing.T) {
		second := appendIncrement(update, map[int]string{19: "<< /Type /Thing >>"}, "", "1 0 R")
		requireTampered(t, inLastTrailer(t, second, fmt.Sprintf("/Prev %d", end), fmt.Sprintf("/Prev %d", last)))
	})
	t.Run("the word in a title is not a trailer", func(t *testing.T) {
		requireAllTamperEvident(t, validate(t, appendIncrement(ceremony,
			map[int]string{18: "<< /Title (Semi trailer lease) >>"}, "", "1 0 R")))
	})
	t.Run("a chain of good updates passes", func(t *testing.T) {
		second := appendIncrement(update, map[int]string{19: "<< /Type /Thing >>"}, "", "1 0 R")
		requireAllTamperEvident(t, validate(t, second))
	})
}

func TestObjectStreams_LaterStreamTrailerChains(t *testing.T) {
	base := objStmBase(t, "/ObjStm", func(b []byte) []byte { return deflate(t, b) })
	offs := startxrefs(t, base)
	for name, u := range map[string]xsUpdate{
		"/Prev missing": {objs: dssOnly(nil), prev: "none"},
		"/Prev wrong":   {objs: dssOnly(nil), prev: "/Prev 9"},
		"/Prev not an integer": {objs: dssOnly(nil),
			prev: fmt.Sprintf("/Prev %d 0 R", offs[len(offs)-1])},
		"/Encrypt behind an escape": {objs: dssOnly(nil), dictExtra: "/Encr#79pt 21 0 R"},
		"/XRefStm behind an escape": {objs: dssOnly(nil), dictExtra: "/XRef#53tm 9"},
	} {
		t.Run(name, func(t *testing.T) { refused(t, base, u.appendTo(t, base)) })
	}
}

// An empty stream divides by anything, so nothing but this bound stood between
// a two-digit dict and a 2 GiB allocation outside the decode budget.
func TestXrefStream_ColumnsWiderThanTheStream(t *testing.T) {
	parms := func(cols int) *pdfValue {
		v, err := newLexer([]byte(fmt.Sprintf("<< /Predictor 12 /Columns %d >>", cols)), 0).value()
		if err != nil {
			t.Fatal(err)
		}
		return &v
	}
	for _, data := range [][]byte{nil, {2, 1}} {
		if _, err := undoPredictor(data, parms(2147483647)); err == nil {
			t.Fatalf("%d bytes accepted with /Columns 2147483647", len(data))
		}
	}
	if out, err := undoPredictor([]byte{2, 1, 2}, parms(2)); err != nil || !bytes.Equal(out, []byte{1, 2}) {
		t.Fatalf("a real row: %v %v", out, err)
	}
}

// signedOver builds a document whose one signature covers exactly base, plus
// a small well-formed update, so that Validate reaches the revision checker.
// The signature itself is garbage: it is the path there that is being timed.
func signedOver(t *testing.T, base []byte) []byte {
	t.Helper()
	const dict = "<< /Type /Sig /ByteRange [0 0000000000 0000000000 0000000000] /Contents <00> >>"
	sig := fmt.Sprintf("\n99 0 obj\n%s\nendobj\n", dict)
	eof := bytes.LastIndex(base, []byte("startxref"))
	out := append(append(bytes.Clone(base[:eof]), sig...), base[eof:]...)
	out = bytes.Replace(out, []byte("[0 0000000000 0000000000 0000000000]"),
		[]byte(fmt.Sprintf("[0 %010d %010d %010d]", 10, 20, len(out)-20)), 1)
	return appendIncrement(out, map[int]string{98: "<< /Type /Thing >>"}, "", "1 0 R")
}

// validateWithin fails unless Validate comes back close to its deadline. The
// margin is one value: 1 MiB of lexing takes about 2 s under the race detector
// on this box, and nothing inside one value checks the clock.
func validateWithin(t *testing.T, pdf []byte, deadline, margin time.Duration) *Report {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), deadline)
	defer cancel()
	done := make(chan *Report, 1)
	go func() {
		rep, _ := NewVerifier(VerifierOptions{SkipNetworkLookups: true}).Validate(ctx, pdf)
		done <- rep
	}()
	select {
	case rep := <-done:
		return rep
	case <-time.After(deadline + margin):
		t.Fatalf("Validate still running %s past a %s deadline on %d bytes", margin, deadline, len(pdf))
		return nil
	}
}

func requireNotIntact(t *testing.T, rep *Report) {
	t.Helper()
	if rep == nil || rep.TamperEvident {
		t.Fatalf("a hostile file must not read as intact: %+v", rep)
	}
}

func TestValidate_HostileFileReturnsWithinItsDeadline(t *testing.T) {
	const deadline, margin = 50 * time.Millisecond, 8 * time.Second
	array := "[" + strings.Repeat("0 ", maxDictWalk/2) + "]"

	// Many members, each a huge array that fails at the end of the lexer's
	// reach. A few kilobytes of deflate hold them all.
	t.Run("object stream members", func(t *testing.T) {
		const n = 40
		var head strings.Builder
		for i := 0; i < n; i++ {
			fmt.Fprintf(&head, "%d %d ", i+10, i*(len(array)+1))
		}
		body := deflate(t, []byte(head.String()+"\n"+strings.Repeat(array+"\n", n)))
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(6, fmt.Sprintf("<< /Type /ObjStm /N %d /First %d /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream",
			n, head.Len()+1, len(body), body))
		pdf := signedOver(t, p.finish(p.table("/Size 7 /Root 1 0 R")))
		requireNotIntact(t, validateWithin(t, pdf, deadline, margin))
	})

	// One array for all of them: each member would lex it again.
	t.Run("object stream members sharing one value", func(t *testing.T) {
		const n = 64
		var head strings.Builder
		for i := 0; i < n; i++ {
			fmt.Fprintf(&head, "%d 0 ", i+10)
		}
		body := deflate(t, []byte(head.String()+"\n"+array))
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(6, fmt.Sprintf("<< /Type /ObjStm /N %d /First %d /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream",
			n, head.Len()+1, len(body), body))
		pdf := signedOver(t, p.finish(p.table("/Size 7 /Root 1 0 R")))
		requireNotIntact(t, validateWithin(t, pdf, deadline, margin))
	})

	// A stream dict that fails late, named by a startxref line on repeat: the
	// parse is not remembered when it fails.
	t.Run("repeated startxref lines", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(6, "<< /Type /XRef /Pad "+array+" /Bad bare >>")
		at := p.table("/Size 7 /Root 1 0 R")
		for i := 0; i < 2000; i++ {
			fmt.Fprintf(p, "startxref\n%d\n", p.offs[6])
		}
		pdf := signedOver(t, p.finish(at))
		requireNotIntact(t, validateWithin(t, pdf, deadline, margin))
	})

	// Objects that overlap: each header starts a string reaching the limit.
	t.Run("overlapping objects", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		at := p.table("/Size 2 /Root 1 0 R")
		p.WriteString(strings.Repeat("5 0 obj (", maxDictWalk/4))
		pdf := signedOver(t, p.finish(at))
		requireNotIntact(t, validateWithin(t, pdf, deadline, margin))
	})

	// Sections whose trailers cannot be ended.
	t.Run("unterminated trailers", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		at := p.table("/Size 2 /Root 1 0 R")
		p.WriteString(strings.Repeat("xref\ntrailer\n<< /A (", maxDictWalk/4))
		pdf := signedOver(t, p.finish(at))
		requireNotIntact(t, validateWithin(t, pdf, deadline, margin))
	})
}

// A catalog costs no reading once cached, so this loop has to look at the
// clock itself: an update can repeat the catalog and its /DSS many times over.
func TestDSSRefs_StopAtTheDeadline(t *testing.T) {
	pdf := appendIncrement(compressedDoc{}.build(t), dssOnly(nil), "", "1 0 R")
	doc, err := parsePDF(pdf)
	if err != nil {
		t.Fatal(err)
	}
	ix := doc.revisions(context.Background())
	if err := ix.indexObjectStreams(context.Background(), pdf); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := ix.dssRefsAllowed(ctx, pdf, newRevCtx(1), 1, 0); err == nil {
		t.Fatal("no error after the deadline")
	}
}

// One document, one budget: however many ways there are to reach an object,
// the lexer stops once it has read more than any honest document needs. A
// reader that ran out has not checked anything, so that is no verdict of intact.
func TestRevIndex_LexingIsBudgeted(t *testing.T) {
	p := newRawPDF()
	p.obj(1, testCatalog)
	base := p.finish(p.table("/Size 2 /Root 1 0 R"))
	pdf := appendIncrement(base, map[int]string{9: "<< /Type /Thing >>"}, "", "1 0 R")
	check := func(lexed int) error {
		doc, err := parsePDF(pdf)
		if err != nil {
			t.Fatal(err)
		}
		doc.revisions(context.Background()).lexed = lexed
		return laterRevisionsAllowed(context.Background(), doc, len(base))
	}
	if err := check(0); err != nil {
		t.Fatalf("a well-formed update must pass: %v", err)
	}
	if err := check(maxLexed + 1); err == nil {
		t.Fatal("update accepted with the budget spent")
	}
}

// A field not yet signed may take the keys a signer writes and nothing else:
// /FT /Sig is the author's to put on anything, so it can grant no more.
func TestVerify_SignatureFieldShapeGrantsNoRewrite(t *testing.T) {
	ceremony := readFixture(t, "ceremony-3sig.pdf")
	const page = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> " +
		"/Annots [6 0 R 10 0 R 14 0 R] /FT /Sig /Contents %s >>"
	const pages = "<< /Type /Pages /FT /Sig /Kids %s /Count 1 >>"
	const font = "<< /Type /Font /Subtype /Type1 /BaseFont %s /FT /Sig >>"
	const field = "<< /FT /Sig /Type /Annot /Subtype /Widget /T (Sig4) /Rect [0 0 0 0] /F 132 /P 3 0 R%s >>"
	forged := "<< /Length 6 >>\nstream\nFORGED\nendstream"
	check := func(t *testing.T, signed, after map[int]string) error {
		t.Helper()
		stage1 := appendIncrement(ceremony, signed, "", "1 0 R")
		doc, err := parsePDF(appendIncrement(stage1, after, "", "1 0 R"))
		if err != nil {
			t.Fatalf("parse: %v", err)
		}
		return laterRevisionsAllowed(context.Background(), doc, len(stage1))
	}
	for name, c := range map[string]struct{ signed, after map[int]string }{
		"page rewritten": {
			map[int]string{3: fmt.Sprintf(page, "4 0 R")},
			map[int]string{3: fmt.Sprintf(page, "18 0 R"), 18: forged},
		},
		"page tree emptied": {
			map[int]string{2: fmt.Sprintf(pages, "[3 0 R]")},
			map[int]string{2: fmt.Sprintf(pages, "[]")},
		},
		"font replaced": {
			map[int]string{5: fmt.Sprintf(font, "/Helvetica")},
			map[int]string{5: fmt.Sprintf(font, "/Courier")},
		},
	} {
		t.Run(name, func(t *testing.T) {
			if err := check(t, c.signed, c.after); err == nil {
				t.Fatal("laterRevisionsAllowed = nil, want the update refused")
			}
		})
	}

	empty := map[int]string{18: fmt.Sprintf(field, "")}
	for name, c := range map[string]struct {
		cur string
		ok  bool
	}{
		"a real field gets signed":    {fmt.Sprintf(field, " /V 19 0 R"), true},
		"signed with an appearance":   {fmt.Sprintf(field, " /V 19 0 R /AP << /N 19 0 R >>"), true},
		"a field gains a foreign key": {fmt.Sprintf(field, " /V 19 0 R /Parent 3 0 R"), false},
		"a field keeps /FT, loses /T": {"<< /FT /Sig /Type /Annot /Subtype /Widget /Rect [0 0 0 0] /F 132 /P 3 0 R >>", false},
		"a field stops being a field": {"<< /Type /Annot /Subtype /Widget /T (Sig4) /Rect [0 0 0 0] /F 132 /P 3 0 R >>", false},
	} {
		t.Run(name, func(t *testing.T) {
			err := check(t, empty, map[int]string{18: c.cur, 19: "<< /Type /Sig >>"})
			if c.ok && err != nil {
				t.Fatalf("laterRevisionsAllowed = %v, want nil", err)
			}
			if !c.ok && err == nil {
				t.Fatal("laterRevisionsAllowed = nil, want the update refused")
			}
		})
	}
}
