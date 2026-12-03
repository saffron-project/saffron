//go:build linux && cgo

package platform

/*
#cgo LDFLAGS: -ldl -lpthread
#include <dlfcn.h>
#include <pthread.h>
#include <stdlib.h>
#include <string.h>
typedef struct {const char *text,*html;int done,ok;pthread_mutex_t mu;pthread_cond_t cond;} ClipJob;
static void *gtk;
static void *sym(const char *name){return dlsym(gtk,name);}
static int set_clip(void *data){ClipJob *j=data;void *display=((void*(*)(void))sym("gdk_display_get_default"))();int ok=0;if(display){void *clip=((void*(*)(void*))sym("gdk_display_get_clipboard"))(display);void *providers[2];int n=0;const char *texts[2]={j->text,j->html};const char *types[2]={"text/plain;charset=utf-8","text/html"};for(int i=0;i<2;i++){if(i==1&&!strlen(texts[i]))continue;void *bytes=((void*(*)(const void*,size_t))sym("g_bytes_new"))(texts[i],strlen(texts[i]));providers[n++]=((void*(*)(const char*,void*))sym("gdk_content_provider_new_for_bytes"))(types[i],bytes);((void(*)(void*))sym("g_bytes_unref"))(bytes);}void *provider=((void*(*)(void**,size_t))sym("gdk_content_provider_new_union"))(providers,n);ok=((int(*)(void*,void*))sym("gdk_clipboard_set_content"))(clip,provider);((void(*)(void*))sym("g_object_unref"))(provider);}pthread_mutex_lock(&j->mu);j->ok=ok;j->done=1;pthread_cond_signal(&j->cond);pthread_mutex_unlock(&j->mu);return 0;}
static int clipboard(const char *text,const char *html){if(!gtk)gtk=dlopen("libgtk-4.so.1",RTLD_LAZY|RTLD_GLOBAL);if(!gtk)return 0;const char *names[]={"gdk_display_get_default","gdk_display_get_clipboard","g_bytes_new","g_bytes_unref","gdk_content_provider_new_for_bytes","gdk_content_provider_new_union","gdk_clipboard_set_content","g_object_unref","g_main_context_invoke"};for(int i=0;i<9;i++)if(!sym(names[i]))return 0;
// A desktop display must already be initialized by the application.
if(!((void*(*)(void))sym("gdk_display_get_default"))())return 0;
ClipJob j={text,html,0,0,PTHREAD_MUTEX_INITIALIZER,PTHREAD_COND_INITIALIZER};((void(*)(void*,int(*)(void*),void*))sym("g_main_context_invoke"))(NULL,set_clip,&j);pthread_mutex_lock(&j.mu);while(!j.done)pthread_cond_wait(&j.cond,&j.mu);pthread_mutex_unlock(&j.mu);pthread_mutex_destroy(&j.mu);pthread_cond_destroy(&j.cond);return j.ok;}
*/
import "C"
import (
	"saffron/internal/apperr"
	"sync"
	"unsafe"
)

var clipboardMu sync.Mutex

func (s *Service) WriteClipboard(c Clipboard) error {
	clipboardMu.Lock()
	defer clipboardMu.Unlock()
	t := C.CString(c.Text)
	h := C.CString(c.HTML)
	defer C.free(unsafe.Pointer(t))
	defer C.free(unsafe.Pointer(h))
	if C.clipboard(t, h) == 0 {
		return apperr.New(apperr.Unsupported, "GTK4 desktop clipboard unavailable")
	}
	return nil
}
