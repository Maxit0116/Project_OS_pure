import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file Go bug: string escape parser mishandles `\\` vs `\"` and treats
 * trailing content after a closed string as part of the value (edge case).
 *
 * Note: backslashes inside these template literals are doubled so the emitted
 * Go sources keep valid `\\` / escape runes.
 */
const parentFiles: Record<string, string> = {
  "go.mod": `module example.com/jsonescape

go 1.22
`,
  "parser/errors.go": `package parser

import "fmt"

type ParseError struct {
	Pos int
	Msg string
}

func (e *ParseError) Error() string {
	return fmt.Sprintf("parse error at %d: %s", e.Pos, e.Msg)
}
`,
  "parser/string.go": `package parser

// ParseQuotedString parses a JSON-like double-quoted string starting at s[0].
// Returns the decoded value and the number of bytes consumed (including quotes).
func ParseQuotedString(s string) (string, int, error) {
	if len(s) == 0 || s[0] != '"' {
		return "", 0, &ParseError{Pos: 0, Msg: "expected opening quote"}
	}
	var out []byte
	i := 1
	for i < len(s) {
		c := s[i]
		if c == '"' {
			// BUG: continues scanning after close — consumes trailing junk into value.
			i++
			for i < len(s) && s[i] != ',' && s[i] != '}' && s[i] != ']' {
				out = append(out, s[i])
				i++
			}
			return string(out), i, nil
		}
		if c == '\\\\' {
			if i+1 >= len(s) {
				return "", i, &ParseError{Pos: i, Msg: "truncated escape"}
			}
			esc := s[i+1]
			switch esc {
			case '"', '/', 'b', 'f', 'n', 'r', 't':
				// BUG: backslash itself is never produced for "\\\\\\\\".
				if esc == '"' {
					out = append(out, '"')
				} else if esc == 'n' {
					out = append(out, 10) // newline
				} else if esc == 't' {
					out = append(out, 9) // tab
				} else if esc == '/' {
					out = append(out, '/')
				} else if esc == 'b' {
					out = append(out, 8) // backspace
				} else if esc == 'f' {
					out = append(out, 12) // form feed
				} else if esc == 'r' {
					out = append(out, 13) // CR
				}
			case '\\\\':
				// BUG: drops the backslash entirely.
				out = append(out)
			default:
				return "", i, &ParseError{Pos: i, Msg: "invalid escape"}
			}
			i += 2
			continue
		}
		out = append(out, c)
		i++
	}
	return "", i, &ParseError{Pos: i, Msg: "unterminated string"}
}
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "parser/string.go": `package parser

// ParseQuotedString parses a JSON-like double-quoted string starting at s[0].
// Returns the decoded value and the number of bytes consumed (including quotes).
func ParseQuotedString(s string) (string, int, error) {
	if len(s) == 0 || s[0] != '"' {
		return "", 0, &ParseError{Pos: 0, Msg: "expected opening quote"}
	}
	var out []byte
	i := 1
	for i < len(s) {
		c := s[i]
		if c == '"' {
			i++
			return string(out), i, nil
		}
		if c == '\\\\' {
			if i+1 >= len(s) {
				return "", i, &ParseError{Pos: i, Msg: "truncated escape"}
			}
			esc := s[i+1]
			switch esc {
			case '"':
				out = append(out, '"')
			case '\\\\':
				out = append(out, '\\\\')
			case '/':
				out = append(out, '/')
			case 'b':
				out = append(out, 8)
			case 'f':
				out = append(out, 12)
			case 'n':
				out = append(out, 10)
			case 'r':
				out = append(out, 13)
			case 't':
				out = append(out, 9)
			default:
				return "", i, &ParseError{Pos: i, Msg: "invalid escape"}
			}
			i += 2
			continue
		}
		out = append(out, c)
		i++
	}
	return "", i, &ParseError{Pos: i, Msg: "unterminated string"}
}
`,
  "parser/string_test.go": `package parser

import "testing"

func TestSimpleString(t *testing.T) {
	val, n, err := ParseQuotedString("\\"hello\\"")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if val != "hello" || n != 7 {
		t.Fatalf("got %q n=%d", val, n)
	}
}

func TestEscapes(t *testing.T) {
	in := "\\"a\\\\\\\\b\\\\\\"c\\""
	val, n, err := ParseQuotedString(in)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	want := "a\\\\b\\"c"
	if val != want {
		t.Fatalf("escape mishandled: got %q want %q", val, want)
	}
	if n != len(in) {
		t.Fatalf("consumed %d want %d", n, len(in))
	}
}

func TestStopsAtClosingQuote(t *testing.T) {
	val, n, err := ParseQuotedString("\\"x\\",y")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if val != "x" {
		t.Fatalf("trailing junk leaked into value: %q", val)
	}
	if n != 3 {
		t.Fatalf("consumed %d want 3", n)
	}
}
`,
};

export const goJsonEscapeParserFixture: CommitReplayFixtureDefinition = {
  id: "go-json-escape-parser",
  name: "Go JSON string escape / edge parser",
  language: "go",
  prompt:
    "A quoted-string parser drops backslash escapes and swallows trailing junk after the closing quote. Fix escape handling and stop at the closing quote so verification passes.",
  requiredBinaries: ["go"],
  verify: {
    command: "go",
    args: ["test", "./parser", "-count=1"],
    timeoutMs: 60_000,
  },
  testPathGlobs: ["**/*_test.go"],
  parentFiles,
  fixFiles,
};
