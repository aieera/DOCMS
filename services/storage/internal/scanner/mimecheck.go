package scanner

import (
	"archive/zip"
	"bytes"
	"io"
	"path"
	"strings"

	"github.com/h2non/filetype"
)

// ExecutableMIMEBlocklist is the set of MIME patterns we refuse at initiate
// time. These cover both the nominal content-type headers a client would
// send AND the magic-byte detections we run on complete.
//
// Note: we check by MIME type AND by extension at initiate. At complete,
// we re-check via magic bytes and quarantine if the real type is in this
// list even when the declared type was benign.
var ExecutableMIMEBlocklist = map[string]struct{}{
	"application/x-msdownload":                      {}, // .exe, .dll
	"application/x-executable":                      {},
	"application/x-dosexec":                         {},
	"application/vnd.microsoft.portable-executable": {},
	"application/x-msdos-program":                   {},
	"application/x-ms-installer":                    {}, // .msi
	"application/x-ms-shortcut":                     {}, // .lnk
	"application/x-bat":                             {}, // .bat
	"application/x-sh":                              {}, // .sh
	"application/x-python-code":                     {}, // .pyc
	"application/vnd.ms-cab-compressed":             {},
}

// ExecutableExtensions are the filename suffixes we refuse. Checked in
// addition to the MIME blocklist because some uploads arrive with generic
// content-type (application/octet-stream).
var ExecutableExtensions = map[string]struct{}{
	".exe": {}, ".bat": {}, ".cmd": {}, ".sh": {}, ".ps1": {},
	".com": {}, ".scr": {}, ".pif": {}, ".msi": {}, ".dll": {},
	".sys": {}, ".vbs": {}, ".js": {}, ".jar": {}, ".app": {},
}

// IsBlockedMIME returns true when the declared MIME is in our reject list.
func IsBlockedMIME(m string) bool {
	if m == "" {
		return false
	}
	_, bad := ExecutableMIMEBlocklist[strings.ToLower(strings.TrimSpace(m))]
	return bad
}

// IsBlockedExtension returns true when the filename ends in a blocked suffix.
// Does not strip query strings — callers pass the raw filename, not a URL.
func IsBlockedExtension(filename string) bool {
	filename = strings.ToLower(filename)
	for ext := range ExecutableExtensions {
		if strings.HasSuffix(filename, ext) {
			return true
		}
	}
	return false
}

// DetectedType carries the magic-byte detection result. Extension and MIME
// are populated when filetype successfully identifies the bytes; otherwise
// both are empty and IsKnown=false.
type DetectedType struct {
	Extension string
	MIME      string
	IsKnown   bool
}

// DetectFromReader reads up to 262 bytes from r (the size filetype needs
// to cover every signature it knows) and returns the detected type. The
// reader is NOT rewound — callers pre-buffer if they need to re-read.
func DetectFromReader(r io.Reader) (DetectedType, error) {
	head := make([]byte, 262)
	n, err := io.ReadFull(r, head)
	if err != nil && err != io.ErrUnexpectedEOF && err != io.EOF {
		return DetectedType{}, err
	}
	return DetectFromBytes(head[:n])
}

// DetectFromBytes runs h2non/filetype on the provided bytes.
func DetectFromBytes(head []byte) (DetectedType, error) {
	if len(head) == 0 {
		return DetectedType{}, nil
	}
	kind, err := filetype.Match(head)
	if err != nil {
		return DetectedType{}, err
	}
	if kind == filetype.Unknown {
		return DetectedType{IsKnown: false}, nil
	}
	return DetectedType{
		Extension: "." + kind.Extension,
		MIME:      kind.MIME.Value,
		IsKnown:   true,
	}, nil
}

// MIMEMatchesDeclared compares declared vs detected at the subtype level.
// `application/pdf` == `application/pdf` trivially; `image/jpeg` matches
// `image/jpg` (common mis-declare) via the extension fallback.
//
// When declared is empty, any detection is accepted (legacy path).
func MIMEMatchesDeclared(declared string, detected DetectedType) bool {
	if declared == "" || !detected.IsKnown {
		return true
	}
	if strings.EqualFold(declared, detected.MIME) {
		return true
	}
	// Known aliases / common mis-declares.
	aliases := map[string][]string{
		"image/jpeg": {"image/jpg", "image/pjpeg"},
		"image/png":  {"image/x-png"},
		"text/plain": {"application/x-empty"},
	}
	for canonical, alts := range aliases {
		if strings.EqualFold(detected.MIME, canonical) {
			for _, a := range alts {
				if strings.EqualFold(declared, a) {
					return true
				}
			}
		}
	}
	return false
}

// PeekHead reads up to 262 bytes from r into a buffer and returns the
// buffer + a new reader that includes those bytes followed by the rest of
// r. Used when the caller needs both magic-byte detection AND to forward
// the full stream downstream (scan, hash, encrypt) without losing the head.
func PeekHead(r io.Reader) ([]byte, io.Reader, error) {
	head := make([]byte, 262)
	n, err := io.ReadFull(r, head)
	if err != nil && err != io.ErrUnexpectedEOF && err != io.EOF {
		return nil, nil, err
	}
	head = head[:n]
	return head, io.MultiReader(bytes.NewReader(head), r), nil
}

// detectHeadBytes is how much of a file DetectContent shows the library. The
// 262 bytes it advertises cover plain signatures only: its OOXML check walks ZIP
// entries thousands of bytes apart and its OLE checks read offset 512.
const detectHeadBytes = 64 * 1024

// DetectContent identifies a file from its whole content. Given only the first
// bytes, a Word, Excel or PowerPoint file written by Office reads as a bare ZIP,
// so a tenant allowlist of Office types refused real Office files. An archive
// the library still calls a ZIP gets one more look: its directory says whether
// it is an Office package, which also covers the entry order LibreOffice writes.
func DetectContent(data []byte) DetectedType {
	detected, err := DetectFromBytes(data[:min(len(data), detectHeadBytes)])
	if err != nil {
		return DetectedType{}
	}
	if detected.MIME == "application/zip" {
		if office, ok := officePackageType(data); ok {
			return office
		}
	}
	return detected
}

// officePackageType reads a ZIP's directory. An Office package has a
// [Content_Types].xml at its root and its parts in a folder named for the app.
func officePackageType(data []byte) (DetectedType, bool) {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return DetectedType{}, false
	}
	var isPackage bool
	var kind DetectedType
	for _, f := range r.File {
		switch {
		case f.Name == "[Content_Types].xml":
			isPackage = true
		case strings.HasPrefix(f.Name, "word/"):
			kind = DetectedType{Extension: ".docx", MIME: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", IsKnown: true}
		case strings.HasPrefix(f.Name, "xl/"):
			kind = DetectedType{Extension: ".xlsx", MIME: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", IsKnown: true}
		case strings.HasPrefix(f.Name, "ppt/"):
			kind = DetectedType{Extension: ".pptx", MIME: "application/vnd.openxmlformats-officedocument.presentationml.presentation", IsKnown: true}
		}
	}
	return kind, isPackage && kind.IsKnown
}

// containerFormats are formats stored inside a ZIP or OLE file for which the
// bytes can say no more than that container. Only these extensions may answer
// for a container: anything else named .pdf or .txt is simply not what it says.
var containerFormats = map[string]struct{}{
	// OOXML variants, which read as their plain Office type.
	".docm": {}, ".dotx": {}, ".dotm": {}, ".xlsm": {}, ".xlsb": {}, ".xltx": {}, ".xltm": {},
	".pptm": {}, ".potx": {}, ".potm": {}, ".ppsx": {}, ".ppsm": {},
	// OpenDocument.
	".odt": {}, ".ott": {}, ".ods": {}, ".ots": {}, ".odp": {}, ".otp": {}, ".odg": {}, ".odf": {},
	// Other ZIP-based formats.
	".vsdx": {}, ".vsdm": {}, ".xps": {}, ".oxps": {}, ".pages": {}, ".numbers": {}, ".key": {}, ".kmz": {},
	// OLE variants.
	".dot": {}, ".xlt": {}, ".pot": {}, ".pps": {}, ".msg": {}, ".vsd": {}, ".pub": {}, ".mpp": {},
}

// extensionAliases folds spellings of one format onto the extension the library
// reports for it.
var extensionAliases = map[string]string{
	".jpeg": ".jpg", ".jpe": ".jpg", ".jfif": ".jpg",
	".tiff": ".tif",
	".heic": ".heif",
	".mpeg": ".mpg",
	".oga":  ".ogg", ".ogv": ".ogg",
	".tgz": ".gz",
	".eps": ".ps",
	".ai":  ".pdf",
}

func answersForContainer(filename string, detected DetectedType) bool {
	switch detected.Extension {
	case ".zip", ".docx", ".xlsx", ".pptx", ".doc", ".xls", ".ppt":
		_, ok := containerFormats[strings.ToLower(path.Ext(filename))]
		return ok
	}
	return false
}

// containerMIMEPrefixes are the declared types a format stored inside a ZIP or
// OLE file goes by. A file's name decides whether its container may stand in for
// a format; the declared type still has to be one such a format can have. PDF or
// an image has a signature of its own, which these bytes just failed to show.
var containerMIMEPrefixes = []string{
	"application/vnd.openxmlformats-officedocument.",
	"application/vnd.oasis.opendocument.",
	"application/vnd.ms-", // macro-enabled OOXML, .xps, .msg, .xls, .ppt, .mpp, .pub
	"application/msword",
	"application/vnd.visio",
	"application/vnd.apple.",
	"application/x-iwork-",
	"application/x-mspublisher",
	"application/oxps",
	"application/vnd.google-earth.kmz",
}

func declaredContainerFormat(declared string) bool {
	declared = strings.ToLower(strings.TrimSpace(declared))
	for _, prefix := range containerMIMEPrefixes {
		if strings.HasPrefix(declared, prefix) {
			return true
		}
	}
	return false
}

// EffectiveMIME is the type a tenant allowlist judges: what the bytes are, or
// the declared type when they say nothing or only name the container of a
// format built on one.
func EffectiveMIME(declared, filename string, detected DetectedType) string {
	if !detected.IsKnown || (answersForContainer(filename, detected) && declaredContainerFormat(declared)) {
		return declared
	}
	return detected.MIME
}

// ContentExtensionAllowed reports whether what the bytes are is on a tenant's
// extension allowlist, so that list does not rest on the file's name alone. It
// passes when the bytes say nothing: text formats have no signature.
func ContentExtensionAllowed(allowed []string, filename string, detected DetectedType) bool {
	if len(allowed) == 0 || !detected.IsKnown || answersForContainer(filename, detected) {
		return true
	}
	want := canonicalExtension(detected.Extension)
	for _, e := range allowed {
		if canonicalExtension(e) == want {
			return true
		}
	}
	return false
}

func canonicalExtension(ext string) string {
	ext = strings.ToLower(strings.TrimSpace(ext))
	if !strings.HasPrefix(ext, ".") {
		ext = "." + ext
	}
	if canonical, ok := extensionAliases[ext]; ok {
		return canonical
	}
	return ext
}
