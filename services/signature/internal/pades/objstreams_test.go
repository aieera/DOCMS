package pades

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/binary"
	"fmt"
	"sort"
	"strings"
	"testing"
)

// objstm-2sig.pdf and hybrid-2sig.pdf are real output of the DSS sidecar,
// signed twice in sequence the way SealCeremony chains a signer revision and
// the organizational seal. Their inputs were hand-built to the shapes real
// exporters write: objstm has its catalog, pages, page and font in an object
// stream with an xref stream (Acrobat, pdfTeX, Cairo); hybrid has a classic
// table plus /XRefStm for the compressed objects (Word). PDFBox answers the
// first with xref-stream increments and the second with classic ones.
func TestVerify_RealSealOnObjectStreamPDFs(t *testing.T) {
	for _, name := range []string{"objstm-2sig.pdf", "hybrid-2sig.pdf"} {
		t.Run(name, func(t *testing.T) {
			pdf := readFixture(t, name)
			rep := validate(t, pdf)
			if rep.SignatureCount != 2 {
				t.Fatalf("SignatureCount = %d, errors = %v", rep.SignatureCount, rep.Errors)
			}
			requireAllTamperEvident(t, rep)

			at := bytes.Index(pdf, []byte("/Type /ObjStm"))
			if at < 0 {
				t.Fatal("fixture has no object stream")
			}
			flipped := bytes.Clone(pdf)
			flipped[at+1] ^= 0x01
			rep = validate(t, flipped)
			if rep.TamperEvident {
				t.Fatal("a flipped byte in the signed range must read as tampered")
			}
			if rep.SignatureCount != 2 || !contains(rep.Signatures[0].Errors, "digest_mismatch") {
				t.Fatalf("report: %+v", rep)
			}
		})
	}
}

func TestVerify_ObjectStreamLaterRevisionAttacks(t *testing.T) {
	sealed := readFixture(t, "objstm-2sig.pdf")
	last := sealed
	for name, pdf := range map[string][]byte{
		"compressed font rewritten": appendIncrement(last, map[int]string{
			5: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
		}, "", "1 0 R"),
		"compressed page tree rewritten": appendIncrement(last, map[int]string{
			2: "<< /Type /Pages /Kids [] /Count 0 >>",
		}, "", "1 0 R"),
		"trailing junk": append(bytes.Clone(last), []byte("\nTAMPERED\n")...),
	} {
		t.Run(name, func(t *testing.T) {
			rep := validate(t, pdf)
			if rep.TamperEvident {
				t.Fatal("document TamperEvident=true, want false")
			}
			sigs := sigsByCoverage(t, pdf, rep)
			if l := sigs[len(sigs)-1]; l.TamperEvident || !contains(l.Errors, "bytes_after_signature") {
				t.Fatalf("last signature must flag the update: %+v", l)
			}
		})
	}
}

// xsRow is one xref-stream entry: kind 0 free, 1 in use (a = offset, -1 for
// "wherever the object was written"), 2 compressed (a = container, b = index).
type xsRow struct {
	num, kind, a, b int
}

// xsUpdate is an incremental update written with a cross-reference stream.
type xsUpdate struct {
	objs      map[int]string // number → body between "obj" and "endobj"
	rows      []xsRow        // extra entries
	dictExtra string         // extra keys in the stream's dict
	root      string         // key + value; "" is "/Root 1 0 R"
	predictor bool           // write the rows through PNG predictor 12
	filter    string         // "" is /FlateDecode
	noEntry   map[int]bool   // objects written without an xref entry
	startxref func(xrefAt int) int
	prev      string // the /Prev entry; "" is the last startxref, "none" is no entry
}

const (
	xsW0 = 1
	xsW1 = 4
	xsW2 = 2
)

func deflate(t *testing.T, b []byte) []byte {
	t.Helper()
	var out bytes.Buffer
	w := zlib.NewWriter(&out)
	if _, err := w.Write(b); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// objStmBase writes a document in the shape the verifier must index: catalog
// (1), pages (2), page (3) and font (5) in object stream 6, content stream 4
// in the clear, an xref stream (7). stmType is the /Type written on object 6.
func objStmBase(t *testing.T, stmType string, compress func([]byte) []byte) []byte {
	t.Helper()
	var b bytes.Buffer
	b.WriteString("%PDF-1.5\n")
	content := "BT /F1 20 Tf 72 760 Td (Object stream test) Tj ET\n"
	off4 := b.Len()
	fmt.Fprintf(&b, "4 0 obj\n<< /Length %d >>\nstream\n%sendstream\nendobj\n", len(content), content)

	members := []struct {
		num  int
		body string
	}{
		{1, "<< /Type /Catalog /Pages 2 0 R >>"},
		{2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"},
		{3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"},
		{5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"},
	}
	var head, body strings.Builder
	for _, m := range members {
		fmt.Fprintf(&head, "%d %d ", m.num, body.Len())
		body.WriteString(m.body + "\n")
	}
	stm := compress([]byte(head.String() + "\n" + body.String()))
	off6 := b.Len()
	fmt.Fprintf(&b, "6 0 obj\n<< /Type %s /N %d /First %d /Length %d /Filter /FlateDecode >>\nstream\n",
		stmType, len(members), head.Len()+1, len(stm))
	b.Write(stm)
	b.WriteString("\nendstream\nendobj\n")

	off7 := b.Len()
	var rows bytes.Buffer
	row := func(kind, a, c int) {
		rows.WriteByte(byte(kind))
		_ = binary.Write(&rows, binary.BigEndian, uint16(a))
		rows.WriteByte(byte(c))
	}
	row(0, 0, 255)
	row(2, 6, 0)
	row(2, 6, 1)
	row(2, 6, 2)
	row(1, off4, 0)
	row(2, 6, 3)
	row(1, off6, 0)
	row(1, off7, 0)
	x := deflate(t, rows.Bytes())
	fmt.Fprintf(&b, "7 0 obj\n<< /Type /XRef /Size 8 /W [1 2 1] /Root 1 0 R /Length %d /Filter /FlateDecode >>\nstream\n", len(x))
	b.Write(x)
	fmt.Fprintf(&b, "\nendstream\nendobj\nstartxref\n%d\n%%%%EOF\n", off7)
	return b.Bytes()
}

// pngUp encodes rows through PNG predictor 2 (Up), as predictor 12 demands.
func pngUp(rows []byte, cols int) []byte {
	out := make([]byte, 0, len(rows)+len(rows)/cols)
	prev := make([]byte, cols)
	for i := 0; i+cols <= len(rows); i += cols {
		out = append(out, 2)
		for k := 0; k < cols; k++ {
			out = append(out, rows[i+k]-prev[k])
		}
		copy(prev, rows[i:i+cols])
	}
	return out
}

func (u xsUpdate) appendTo(t *testing.T, pdf []byte) []byte {
	t.Helper()
	var b bytes.Buffer
	b.Write(pdf)
	nums := make([]int, 0, len(u.objs))
	for n := range u.objs {
		nums = append(nums, n)
	}
	sort.Ints(nums)
	rows := append([]xsRow{}, u.rows...)
	for _, n := range nums {
		off := b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", n, u.objs[n])
		if !u.noEntry[n] {
			rows = append(rows, xsRow{num: n, kind: 1, a: off})
		}
	}
	const xrefNum = 40
	xrefAt := b.Len()
	rows = append(rows, xsRow{num: xrefNum, kind: 1, a: xrefAt})
	sort.Slice(rows, func(i, j int) bool { return rows[i].num < rows[j].num })

	var raw bytes.Buffer
	index := make([]string, 0, len(rows))
	for _, r := range rows {
		raw.WriteByte(byte(r.kind))
		_ = binary.Write(&raw, binary.BigEndian, uint32(r.a)) // #nosec G115 -- test offsets
		_ = binary.Write(&raw, binary.BigEndian, uint16(r.b)) // #nosec G115 -- test indexes
		index = append(index, fmt.Sprintf("%d 1", r.num))
	}
	body := raw.Bytes()
	parms := ""
	if u.predictor {
		body = pngUp(body, xsW0+xsW1+xsW2)
		parms = fmt.Sprintf(" /DecodeParms << /Predictor 12 /Columns %d >>", xsW0+xsW1+xsW2)
	}
	filter := u.filter
	if filter == "" {
		filter = "/FlateDecode"
		body = deflate(t, body)
	}
	root := u.root
	if root == "" {
		root = "/Root 1 0 R"
	}
	prev := u.prev
	switch prev {
	case "":
		m := startxrefTestRE.FindAllSubmatch(pdf, -1)
		prev = "/Prev " + string(m[len(m)-1][1])
	case "none":
		prev = ""
	}
	fmt.Fprintf(&b, "%d 0 obj\n<< /Type /XRef /Size 41 /W [%d %d %d] /Index [%s] %s %s %s /Length %d /Filter %s%s >>\nstream\n",
		xrefNum, xsW0, xsW1, xsW2, strings.Join(index, " "), root, prev, u.dictExtra, len(body), filter, parms)
	b.Write(body)
	b.WriteString("\nendstream\nendobj\n")
	target := xrefAt
	if u.startxref != nil {
		target = u.startxref(xrefAt)
	}
	fmt.Fprintf(&b, "startxref\n%d\n%%%%EOF\n", target)
	return b.Bytes()
}

// laterCheck runs the revision checker on everything after the prefix.
func laterCheck(t *testing.T, prefix, pdf []byte) error {
	t.Helper()
	doc, err := parsePDF(pdf)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return laterRevisionsAllowed(context.Background(), doc, len(prefix))
}

func dssOnly(extra map[int]string) map[int]string {
	objs := map[int]string{
		1:  "<< /Type /Catalog /Pages 2 0 R /DSS 20 0 R >>",
		20: "<< /Type /DSS /Certs [21 0 R] >>",
		21: "<< /Length 4 >>\nstream\nCERT\nendstream",
	}
	for k, v := range extra {
		objs[k] = v
	}
	return objs
}

func TestObjectStreams_AllowedUpdate(t *testing.T) {
	base := objStmBase(t, "/ObjStm", func(b []byte) []byte { return deflate(t, b) })
	for name, u := range map[string]xsUpdate{
		"xref stream":                {objs: dssOnly(nil)},
		"xref stream with predictor": {objs: dssOnly(nil), predictor: true},
	} {
		t.Run(name, func(t *testing.T) {
			if err := laterCheck(t, base, u.appendTo(t, base)); err != nil {
				t.Fatalf("a DSS-only update must pass: %v", err)
			}
		})
	}
	t.Run("classic table over a compressed catalog", func(t *testing.T) {
		pdf := appendIncrement(base, dssOnly(nil), "", "1 0 R")
		if err := laterCheck(t, base, pdf); err != nil {
			t.Fatalf("a DSS-only update must pass: %v", err)
		}
	})
}

// PDFBox gives a new object the number of the previous cross-reference
// stream: that stream is file structure, nothing references it.
func TestObjectStreams_XrefStreamNumberMayBeReused(t *testing.T) {
	base := objStmBase(t, "/ObjStm", func(b []byte) []byte { return deflate(t, b) })
	pdf := xsUpdate{objs: map[int]string{
		1:  "<< /Type /Catalog /Pages 2 0 R /DSS 7 0 R >>",
		7:  "<< /Type /DSS /Certs [21 0 R] >>",
		21: "<< /Length 4 >>\nstream\nCERT\nendstream",
	}}.appendTo(t, base)
	if err := laterCheck(t, base, pdf); err != nil {
		t.Fatalf("reusing the old xref stream's number must pass: %v", err)
	}
}

// A signed revision that references an object can be changed by defining it
// later, whatever the object is now: a cross-reference stream passed off as
// page content, or a number nothing defines yet. "New objects cannot change
// the document" only holds for numbers nothing references.
func TestObjectStreams_ReferencedNumberIsNotNew(t *testing.T) {
	t.Run("old xref stream as page content", func(t *testing.T) {
		base := objStmBase(t, "/ObjStm", func(b []byte) []byte {
			return deflate(t, bytes.Replace(b, []byte("/Contents 4 0 R"), []byte("/Contents 7 0 R"), 1))
		})
		pdf := xsUpdate{objs: map[int]string{7: "<< /Length 5 >>\nstream\nHELLO\nendstream"}}.appendTo(t, base)
		if err := laterCheck(t, base, pdf); err == nil {
			t.Fatal("update accepted")
		}
	})
	t.Run("dangling reference filled in", func(t *testing.T) {
		p := newRawPDF()
		p.obj(1, testCatalog)
		p.obj(2, testPages)
		p.obj(3, "<< /Type /Page /Parent 2 0 R /Contents 9 0 R >>")
		base := p.finish(p.table("/Size 4 /Root 1 0 R"))
		pdf := appendIncrement(base, map[int]string{9: "<< /Length 5 >>\nstream\nHELLO\nendstream"}, "", "1 0 R")
		if err := laterCheck(t, base, pdf); err == nil {
			t.Fatal("update accepted")
		}
	})
}

func TestObjectStreams_RefusedUpdates(t *testing.T) {
	base := objStmBase(t, "/ObjStm", func(b []byte) []byte { return deflate(t, b) })
	font := map[int]string{5: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"}
	objStm := func(typ string, off int) string {
		member := "5 0\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\n"
		return fmt.Sprintf("<< /Type %s /N 1 /First %d /Length %d >>\nstream\n%s\nendstream", typ, off, len(member), member)
	}
	for name, pdf := range map[string][]byte{
		"compressed object redefined": xsUpdate{objs: font}.appendTo(t, base),
		"compressed page tree redefined": xsUpdate{objs: map[int]string{
			2: "<< /Type /Pages /Kids [] /Count 0 >>",
		}}.appendTo(t, base),
		"catalog repoints its pages": xsUpdate{objs: map[int]string{
			1:  "<< /Type /Catalog /Pages 22 0 R >>",
			22: "<< /Type /Pages /Kids [] /Count 0 >>",
		}}.appendTo(t, base),
		"classic update rewrites a compressed object": appendIncrement(base, font, "", "1 0 R"),
		"entry moves an object into a new object stream": xsUpdate{
			objs: map[int]string{22: objStm("/ObjStm", 4)},
			rows: []xsRow{{num: 5, kind: 2, a: 22}},
		}.appendTo(t, base),
		"object stream in the update": xsUpdate{
			objs: map[int]string{22: objStm("/ObjStm", 4)},
		}.appendTo(t, base),
		"object stream behind an escaped name": xsUpdate{
			objs: map[int]string{22: objStm("/Obj#53tm", 4)},
		}.appendTo(t, base),
		"entry frees an object":              xsUpdate{objs: dssOnly(nil), rows: []xsRow{{num: 5, kind: 0}}}.appendTo(t, base),
		"entry re-points into signed bytes":  xsUpdate{objs: dssOnly(nil), rows: []xsRow{{num: 4, kind: 1, a: 9}}}.appendTo(t, base),
		"unknown entry type":                 xsUpdate{objs: dssOnly(nil), rows: []xsRow{{num: 5, kind: 9}}}.appendTo(t, base),
		"root replaced":                      xsUpdate{objs: dssOnly(nil), root: "/Root 21 0 R"}.appendTo(t, base),
		"root replaced behind an escape":     xsUpdate{objs: dssOnly(nil), root: "/R#6Fot 21 0 R"}.appendTo(t, base),
		"hybrid reference in a later update": xsUpdate{objs: dssOnly(nil), dictExtra: "/XRefStm 9"}.appendTo(t, base),
		"unsupported filter":                 xsUpdate{objs: dssOnly(nil), filter: "/LZWDecode"}.appendTo(t, base),
		"startxref at a plain object": xsUpdate{
			objs:      dssOnly(nil),
			startxref: func(int) int { return len(base) },
		}.appendTo(t, base),
		"xref stream no startxref reaches": appendIncrement(base, dssOnly(map[int]string{
			22: "<< /Type /XRef /Size 8 /W [1 2 1] /Length 0 >>\nstream\n\nendstream",
		}), "", "1 0 R"),
		"object that does not parse": xsUpdate{
			objs: dssOnly(map[int]string{22: "<< /Fake (unterminated"}),
		}.appendTo(t, base),
	} {
		t.Run(name, func(t *testing.T) {
			if err := laterCheck(t, base, pdf); err == nil {
				t.Fatal("update accepted")
			}
		})
	}
}

// An object stream the verifier cannot read may hold any object of the signed
// revision, so nothing appended after it can be classified.
func TestObjectStreams_UnreadableStreamFailsClosed(t *testing.T) {
	font := map[int]string{5: "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>"}
	for name, base := range map[string][]byte{
		"body is not deflate": objStmBase(t, "/ObjStm", func(b []byte) []byte { return b }),
		"decodes past the budget": objStmBase(t, "/ObjStm", func([]byte) []byte {
			return deflate(t, make([]byte, maxStreamInflate+1))
		}),
	} {
		t.Run(name, func(t *testing.T) {
			if err := laterCheck(t, base, appendIncrement(base, dssOnly(nil), "", "1 0 R")); err == nil {
				t.Fatal("update accepted over an unreadable object stream")
			}
		})
	}
	t.Run("escaped type is still an object stream", func(t *testing.T) {
		base := objStmBase(t, "/Obj#53tm", func(b []byte) []byte { return deflate(t, b) })
		if err := laterCheck(t, base, appendIncrement(base, font, "", "1 0 R")); err == nil {
			t.Fatal("a compressed object hidden behind an escaped name was rewritten")
		}
	})
}

func TestEmbed_RefusesObjectStreamPDFs(t *testing.T) {
	_, err := NewEmbedder(NewVerifier(VerifierOptions{SkipNetworkLookups: true}), nil, nil).
		Embed(context.Background(), readFixture(t, "objstm-2sig.pdf"), EmbedOptions{})
	if err == nil || !strings.Contains(err.Error(), ErrUnsupportedObjStream.Error()) {
		t.Fatalf("err = %v, want ErrUnsupportedObjStream: embedDSS writes classic tables only", err)
	}
}

// annots-indirect-2sig.pdf is real sidecar output for a page that already had
// a link annotation, held in an indirect /Annots array. The first signature's
// own revision rewrites the page with the array inline, so the seal's revision
// grows an inline list like any other. The list still may not lose an entry or
// gain one that is not a signature field.
func TestVerify_RealSealOnIndirectAnnots(t *testing.T) {
	pdf := readFixture(t, "annots-indirect-2sig.pdf")
	rep := validate(t, pdf)
	if rep.SignatureCount != 2 {
		t.Fatalf("SignatureCount = %d", rep.SignatureCount)
	}
	requireAllTamperEvident(t, rep)

	page := func(annots string) string {
		return "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R " +
			"/Resources << /Font << /F1 5 0 R >> >> /Annots " + annots + " >>"
	}
	for name, annots := range map[string]string{
		"link annotation dropped from the list": "[8 0 R 12 0 R]",
		"foreign annotation added to the list":  "[7 0 R 8 0 R 12 0 R 20 0 R]",
	} {
		t.Run(name, func(t *testing.T) {
			tampered := appendIncrement(pdf, map[int]string{
				3:  page(annots),
				20: "<< /Type /Annot /Subtype /FreeText /Rect [0 0 300 200] /Contents (Pay 900 EUR) >>",
			}, "", "1 0 R")
			if rep := validate(t, tampered); rep.TamperEvident {
				t.Fatal("document TamperEvident=true, want false")
			}
		})
	}
}
