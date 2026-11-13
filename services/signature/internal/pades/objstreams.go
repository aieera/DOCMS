package pades

import (
	"bytes"
	"compress/zlib"
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"sort"
	"strconv"
)

// Cross-reference streams and object streams (ISO 32000-1 7.5.7, 7.5.8).
//
// Most exporters compress their structure: the catalog, pages and fonts sit
// inside object streams, located by a cross-reference stream. The ByteRange
// digest covers those bytes like any others, so verifying a signature needs
// none of this. The revision checker does:
//
//   - A compressed object has no `N G obj` header, so it would look absent.
//     A later revision that redefines it would then pass as a new object, so
//     every object stream is decoded and its members join the index, and one
//     that cannot be decoded fails the check: what it holds is unknown. What
//     counts as an object stream is the signed cross-reference's call: a
//     reader goes wherever a compressed entry sends it, whatever that
//     object's /Type says, so an entry this index cannot resolve fails the
//     check too (readSignedXref).
//   - PDFBox writes an incremental update to such a file as a cross-reference
//     stream, so those are read like classic tables. An update may not use
//     object streams itself (PDFBox does not): its objects stay readable and
//     every rule in revisions.go keeps applying to them.
//   - A cross-reference stream is file structure, not a document object:
//     nothing references it, and PDFBox gives its number to the next new
//     object. So it is left out of the definitions in revIndex.byNum, and a
//     later object with that number is a new one.
//
// As with plain objects, the last definition in file order stands for the
// object's value in the revision before an update. Only FlateDecode (with or
// without a PNG predictor) is decoded, the only filter these streams use in
// practice; anything else fails closed.

// maxStreamInflate caps what one document's object and cross-reference
// streams may decode to in total. The input is an upload: a few kilobytes
// of deflate can claim gigabytes.
const maxStreamInflate = 64 << 20

// packKey names one compressed definition: the object's number and the
// header offset of the object stream holding it. That offset is what stands
// for the definition in revIndex.byNum, so file-order lookups work unchanged.
type packKey struct{ num, off int }

// packedObj is one object inside a decoded object stream.
type packedObj struct {
	index  int       // its place in the stream
	dict   *pdfValue // nil when it is not a dictionary
	unread bool      // it did not parse
}

// objAt parses the top-level value of the object whose header starts at off.
// ok is false when it does not parse.
func (ix *revIndex) objAt(raw []byte, off int) (*pdfValue, bool) {
	m := objHeadRE.FindIndex(raw[off:min(off+48, len(raw))])
	if m == nil {
		return nil, false
	}
	lx := newLexer(raw, off+m[1])
	v, err := ix.read(lx)
	if err != nil {
		return nil, false
	}
	if v.kind == 'd' {
		readStreamSpan(raw, off+m[1], lx.i, &v)
	}
	return &v, true
}

// intOf returns a direct non-negative integer value.
func intOf(v pdfValue) (int, bool) { //nolint:gocritic // hugeParam: callers pass non-addressable map entries (dict[key]); value semantics keep the revision checker free of aliasing
	if v.kind != 'N' {
		return 0, false
	}
	f, err := strconv.ParseFloat(v.canon, 64)
	if err != nil || f < 0 || f > math.MaxInt32 || f != math.Trunc(f) {
		return 0, false
	}
	return int(f), true
}

func intOr(d *pdfValue, key string, def int) (int, bool) {
	v, has := d.dict[key]
	if !has {
		return def, true
	}
	return intOf(v)
}

// singleFilter returns the stream's only filter and its parameters.
func singleFilter(v *pdfValue) (string, *pdfValue, error) {
	f, has := v.dict["/Filter"]
	if !has {
		return "", nil, nil
	}
	p := v.dict["/DecodeParms"]
	if f.kind == 'a' {
		if len(f.items) != 1 {
			return "", nil, errors.New("more than one stream filter")
		}
		f = f.items[0]
		if p.kind == 'a' {
			if len(p.items) != 1 {
				return "", nil, errors.New("more than one set of filter parameters")
			}
			p = p.items[0]
		}
	}
	switch {
	case f.kind != 'n':
		return "", nil, errors.New("indirect stream filter")
	case p.kind == 0 || p.canon == "null":
		return f.canon, nil, nil
	case p.kind != 'd':
		return "", nil, errors.New("indirect filter parameters")
	}
	return f.canon, &p, nil
}

// decodeStream returns the decoded body of the stream with dict v, spending
// the document's decode budget.
func (ix *revIndex) decodeStream(v *pdfValue) ([]byte, error) {
	if !v.stream || !v.spanOK {
		return nil, errors.New("not a stream whose /Length lands on endstream")
	}
	filter, parms, err := singleFilter(v)
	if err != nil {
		return nil, err
	}
	switch filter {
	case "":
		return v.body, nil
	case "/FlateDecode":
	default:
		return nil, fmt.Errorf("unsupported filter %s", filter)
	}
	zr, err := zlib.NewReader(bytes.NewReader(v.body))
	if err != nil {
		return nil, fmt.Errorf("inflate: %w", err)
	}
	defer func() { _ = zr.Close() }()
	left := maxStreamInflate - ix.inflated
	out, err := io.ReadAll(io.LimitReader(zr, int64(left)+1))
	ix.inflated += len(out) // a stream that fails after inflating spends too
	if err != nil {
		return nil, fmt.Errorf("inflate: %w", err)
	}
	if len(out) > left {
		return nil, fmt.Errorf("streams decode past %d bytes", maxStreamInflate)
	}
	return undoPredictor(out, parms)
}

// undoPredictor reverses a PNG predictor in place (a row at a time, one
// byte per sample: what cross-reference streams use). TIFF prediction and
// other sample layouts are refused.
func undoPredictor(data []byte, parms *pdfValue) ([]byte, error) {
	if parms == nil {
		return data, nil
	}
	pred, ok1 := intOr(parms, "/Predictor", 1)
	colors, ok2 := intOr(parms, "/Colors", 1)
	bits, ok3 := intOr(parms, "/BitsPerComponent", 8)
	cols, ok4 := intOr(parms, "/Columns", 1)
	switch {
	case !ok1 || !ok2 || !ok3 || !ok4:
		return nil, errors.New("indirect predictor parameters")
	case pred == 1:
		return data, nil
	case pred < 10 || pred > 15 || colors != 1 || bits != 8 || cols < 1:
		return nil, fmt.Errorf("unsupported predictor %d", pred)
	case cols > len(data): // /Columns sizes the buffers below, outside the decode budget
		return nil, errors.New("predictor rows are wider than the stream")
	case len(data)%(cols+1) != 0:
		return nil, errors.New("predictor rows do not fit the stream")
	}
	out := make([]byte, 0, len(data)/(cols+1)*cols)
	prev := make([]byte, cols)
	for i := 0; i < len(data); i += cols + 1 {
		row := data[i+1 : i+1+cols]
		for k := range row {
			var left, upLeft byte
			if k > 0 {
				left, upLeft = row[k-1], prev[k-1] //nolint:gosec // G602: prev and row are both cols long
			}
			switch data[i] {
			case 0:
			case 1:
				row[k] += left
			case 2:
				row[k] += prev[k]
			case 3:
				row[k] += byte((int(left) + int(prev[k])) / 2) // #nosec G115 -- the mean of two bytes is a byte
			case 4:
				row[k] += paeth(left, prev[k], upLeft)
			default:
				return nil, fmt.Errorf("unknown predictor row tag %d", data[i])
			}
		}
		out = append(out, row...)
		prev = row
	}
	return out, nil
}

func paeth(a, b, c byte) byte {
	p := int(a) + int(b) - int(c)
	pa, pb, pc := abs(p-int(a)), abs(p-int(b)), abs(p-int(c))
	switch {
	case pa <= pb && pa <= pc:
		return a
	case pb <= pc:
		return b
	}
	return c
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// parseXrefStream reads the cross-reference stream whose object header is at
// off, into the same entries a classic table gives (plus compressed ones).
// budget bounds the entries read. ok is false for anything else at off, and
// for an entry type this reader does not know.
func (ix *revIndex) parseXrefStream(raw []byte, off, budget int) ([]xrefEntry, *pdfValue, bool) {
	v, parsed := ix.objAt(raw, off)
	if !parsed || v.kind != 'd' || v.nameOf("/Type") != "/XRef" {
		return nil, nil, false
	}
	data, err := ix.decodeStream(v)
	if err != nil {
		return nil, nil, false
	}
	wv := v.dict["/W"]
	if wv.kind != 'a' || len(wv.items) != 3 {
		return nil, nil, false
	}
	var w [3]int
	for i := range wv.items {
		n, ok := intOf(wv.items[i])
		if !ok || n > 8 {
			return nil, nil, false
		}
		w[i] = n
	}
	rowLen := w[0] + w[1] + w[2]
	if rowLen == 0 {
		return nil, nil, false
	}
	size, ok := intOf(v.dict["/Size"])
	if !ok {
		return nil, nil, false
	}
	index := []int{0, size}
	if iv, has := v.dict["/Index"]; has {
		if iv.kind != 'a' || len(iv.items)%2 != 0 {
			return nil, nil, false
		}
		index = index[:0]
		for i := range iv.items {
			n, ok := intOf(iv.items[i])
			if !ok {
				return nil, nil, false
			}
			index = append(index, n)
		}
	}
	field := func(b []byte) int64 {
		var n int64
		for _, c := range b {
			if n > math.MaxInt64>>8 {
				return math.MaxInt64 // never a valid offset
			}
			n = n<<8 | int64(c)
		}
		return n
	}
	var out []xrefEntry
	pos := 0
	for s := 0; s < len(index); s += 2 {
		first, count := index[s], index[s+1]
		if count > budget-len(out) || count > (len(data)-pos)/rowLen {
			return nil, nil, false
		}
		for k := 0; k < count; k++ {
			row := data[pos : pos+rowLen]
			pos += rowLen
			kind := int64(1) // ISO 32000-1 table 18: the default for /W [0 ...]
			if w[0] > 0 {
				kind = field(row[:w[0]])
			}
			e := xrefEntry{num: first + k, at: off}
			switch kind {
			case 0:
				e.free = true
			case 1:
				e.off = field(row[w[0] : w[0]+w[1]])
			case 2:
				e.packed = true
				e.box = int(field(row[w[0] : w[0]+w[1]])) // #nosec G115 -- int is 64 bits here; a wild value resolves to nothing
				e.index = int(field(row[w[0]+w[1]:]))     // #nosec G115 -- as above
			default:
				return nil, nil, false
			}
			out = append(out, e)
		}
	}
	return out, v, true
}

// indexXrefStreams adds every cross-reference stream a reader can reach to
// the sections: what a startxref points at, and what a section's /Prev or
// /XRefStm names. A stream's dict is its trailer, and unlike a text scan the
// parsed dict sees through name escapes. Each offset is tried once: a failed
// parse is not a section, and a run of startxref lines would repeat it.
func (ix *revIndex) indexXrefStreams(raw []byte) {
	work := make([]int, 0, len(ix.startxref)+len(ix.sections))
	for _, s := range ix.startxref {
		work = append(work, s.val)
	}
	for _, at := range ix.sections {
		work = ix.appendLinks(work, at)
	}
	tried := map[int]bool{}
	for len(work) > 0 {
		off := work[len(work)-1]
		work = work[:len(work)-1]
		if off < 0 || off >= len(raw) || ix.isSection[off] || tried[off] {
			continue
		}
		tried[off] = true
		if ix.ctx.Err() != nil {
			return
		}
		entries, dict, ok := ix.parseXrefStream(raw, off, maxXrefEntries-len(ix.entries))
		if !ok {
			continue
		}
		ix.sections = append(ix.sections, off)
		ix.isSection[off] = true
		ix.entries = append(ix.entries, entries...)
		ix.trailers[off] = dict
		ix.forgetDef(off)
		work = ix.appendLinks(work, off)
	}
}

// appendLinks adds the sections the one at offset at names.
func (ix *revIndex) appendLinks(work []int, at int) []int {
	if t := ix.trailers[at]; t != nil {
		for _, key := range []string{"/Prev", "/XRefStm"} {
			if n, ok := intOf(t.dict[key]); ok {
				work = append(work, n)
			}
		}
	}
	return work
}

// forgetDef drops the header at off from byNum; defs keeps it.
func (ix *revIndex) forgetDef(off int) {
	k := sort.Search(len(ix.defs), func(i int) bool { return ix.defs[i].off >= off })
	if k == len(ix.defs) || ix.defs[k].off != off {
		return
	}
	offs := ix.byNum[ix.defs[k].num]
	if p := sort.SearchInts(offs, off); p < len(offs) && offs[p] == off {
		ix.byNum[ix.defs[k].num] = append(offs[:p:p], offs[p+1:]...)
	}
}

// noteRefs records that the definition at off references every object in v.
func (ix *revIndex) noteRefs(v *pdfValue, off int) {
	switch v.kind {
	case 'r':
		if at, seen := ix.firstRef[v.ref]; !seen || off < at {
			ix.firstRef[v.ref] = off
		}
	case 'a':
		for i := range v.items {
			ix.noteRefs(&v.items[i], off)
		}
	case 'd':
		for _, e := range v.dict { //nolint:gocritic // rangeValCopy: map values are not addressable
			ix.noteRefs(&e, off)
		}
	}
}

// indexObjectStreams adds the members of every object stream to the index,
// and records what every object references. Every header is parsed, not a
// text scan for /ObjStm: the /Type name can be spelled with escapes. Runs
// once, when a document has later revisions.
func (ix *revIndex) indexObjectStreams(ctx context.Context, raw []byte) error {
	if ix.packedDone {
		return ix.packedErr
	}
	touched := map[int]bool{}
	for _, d := range ix.defs {
		if err := ctx.Err(); err != nil {
			return err
		}
		v, ok := ix.objAt(raw, d.off)
		if !ok {
			// A header the scan found in a stream body need not be an
			// object, so this alone refuses nothing: an xref entry that
			// lands here does (readSignedXref).
			ix.unread[d.off] = true
			continue
		}
		ix.noteRefs(v, d.off)
		if v.kind != 'd' || v.nameOf("/Type") != "/ObjStm" {
			continue
		}
		if ix.packedErr = ix.addObjStm(ctx, v, d, touched); ix.packedErr != nil {
			break
		}
	}
	for n := range touched {
		sort.Ints(ix.byNum[n])
	}
	if ix.packedErr == nil && ix.lexed > maxLexed {
		ix.packedErr = errTooMuchToRead
	}
	ix.packedDone = true
	return ix.packedErr
}

func (ix *revIndex) addObjStm(ctx context.Context, v *pdfValue, c objDef, touched map[int]bool) error {
	body, err := ix.decodeStream(v)
	if err != nil {
		return fmt.Errorf("unreadable object stream %d: %w", c.num, err)
	}
	n, ok1 := intOf(v.dict["/N"])
	first, ok2 := intOf(v.dict["/First"])
	if !ok1 || !ok2 || first > len(body) || n > maxIndexedObjects-len(ix.packed) {
		return fmt.Errorf("unreadable object stream %d: bad /N or /First", c.num)
	}
	lx := newLexer(body[:first], 0)
	ended := first // where the last member ended
	for i := 0; i < n; i++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		a, err1 := ix.read(lx)
		b, err2 := ix.read(lx)
		num, ok1 := intOf(a)
		rel, ok2 := intOf(b)
		if err1 != nil || err2 != nil || !ok1 || !ok2 || first+rel >= len(body) {
			return fmt.Errorf("unreadable object stream %d: bad member %d", c.num, i)
		}
		key := packKey{num, c.off}
		if _, dup := ix.packed[key]; dup || num == c.num || first+rel < ended {
			// PDF.js cuts a member at the next one's offset and other
			// readers do not, so an overlap means two different objects.
			return fmt.Errorf("unreadable object stream %d: ambiguous member %d", c.num, num)
		}
		p := &packedObj{index: i}
		ix.packed[key] = p
		ix.byNum[num] = append(ix.byNum[num], c.off)
		touched[num] = true
		mx := newLexer(body, first+rel)
		member, err := ix.read(mx)
		ended = mx.i
		if err != nil {
			p.unread = true
			continue
		}
		ix.noteRefs(&member, c.off)
		if member.kind == 'd' {
			p.dict = &member
		}
	}
	return nil
}

// defOffAt returns the header offset of the object p falls in, or -1.
func (ix *revIndex) defOffAt(p int) int {
	k := sort.Search(len(ix.defs), func(i int) bool { return ix.defs[i].off > p })
	if k == 0 {
		return -1
	}
	return ix.defs[k-1].off
}

// tailStructureAllowed checks how the bytes from `from` on are structured:
// every cross-reference stream is a real section that a startxref reaches,
// nothing there is hybrid or an object stream, and every object parses (one
// this reader cannot parse might be either of those to a laxer reader).
func (ix *revIndex) tailStructureAllowed(ctx context.Context, raw []byte, from int) error {
	for _, p := range ix.xrefStrm {
		if p < from {
			continue
		}
		if bytes.HasPrefix(raw[p:], []byte("/XRefStm")) {
			return errors.New("later revision uses a hybrid cross-reference")
		}
		if !ix.isSection[ix.defOffAt(p)] {
			return errors.New("later revision has a cross-reference stream no startxref reaches")
		}
	}
	first := sort.Search(len(ix.defs), func(i int) bool { return ix.defs[i].off >= from })
	for _, d := range ix.defs[first:] {
		if err := ctx.Err(); err != nil {
			return err
		}
		v, ok := ix.objAt(raw, d.off)
		if !ok {
			return fmt.Errorf("later revision has an unreadable object %d", d.num)
		}
		if v.kind != 'd' {
			continue
		}
		switch v.nameOf("/Type") {
		case "/ObjStm":
			return fmt.Errorf("later revision uses object stream %d", d.num)
		case "/XRef":
			if !ix.isSection[d.off] {
				return errors.New("later revision has a cross-reference stream no startxref reaches")
			}
		}
	}
	return nil
}
