package platform

import "fmt"

func cfHTML(fragment string) string {
	const head = "Version:0.9\r\nStartHTML:%010d\r\nEndHTML:%010d\r\nStartFragment:%010d\r\nEndFragment:%010d\r\n"
	start := len(fmt.Sprintf(head, 0, 0, 0, 0))
	before := "<html><body><!--StartFragment-->"
	after := "<!--EndFragment--></body></html>"
	return fmt.Sprintf(head, start, start+len(before)+len(fragment)+len(after), start+len(before), start+len(before)+len(fragment)) + before + fragment + after
}
