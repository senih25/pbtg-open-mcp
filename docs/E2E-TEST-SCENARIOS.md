# Personal Browser & Terminal MCP — Uçtan Uca Test Senaryoları

Bu belge, Manus hesabında etkin olan **Personal Browser & Terminal MCP** connector’ının varsayılan **56 araçlık** yüzeyini güvenli ve tekrarlanabilir biçimde test etmek içindir.

- 30 `browser_*` aracı
- 26 `terminal_*` aracı
- Connector: `Personal Browser & Terminal MCP`
- Transport: stdio
- Önerilen test ortamı: izole Chromium profili + `/tmp/pbt-e2e`
- Test domaini: `https://example.com`

> Bu senaryolar gerçek kullanıcı hesabı, parola, ödeme, banka, e-posta veya üretim verisi kullanmaz. Gerçek Chrome profilini bağlamadan önce aynı senaryoları izole profil ile tamamlayın.

## Önemli: `manus-mcp-cli` ne zaman kullanılır?

Bu belgedeki `manus-mcp-cli tool call ...` satırları, **connector’ın doğrudan terminalden doğrulanması, CI/smoke testi ve kanıt üretimi** içindir. Normal Manus sohbetinde veya Claude Desktop’ta bu komutları yazmanız gerekmez; istemci MCP araçlarını kendisi keşfeder ve çağırır.

Normal kullanımda Manus’a doğal dilde şunu yazmanız yeterlidir:

```text
Example.com'u izole tarayıcı profilinde aç, sayfa başlığını ve erişilebilirlik snapshot'ını kontrol et; ardından sonucu /tmp/pbt-e2e/result.md dosyasına yaz.
```

Claude Desktop/Cursor gibi istemcilerde de yalnızca MCP server yapılandırmasını bir kez ekleyin. Sonrasında araç çağrılarını istemci yapar. `manus-mcp-cli` özellikle şu durumlarda tercih edilir:

1. Connector’ın Manus hesabında etkin olup olmadığını doğrulamak.
2. Tek bir aracı kesin JSON girdisiyle smoke test etmek.
3. CI veya release kanıtı üretmek.
4. Bir aracın tam şemasını `tool get` ile incelemek.

## 1. Ön koşullar

### 1.1 Connector ve araç listesi

```bash
manus-mcp-cli tool list --server 'Personal Browser & Terminal MCP'
```

Beklenen sonuç:

```text
Tools available on server 'personal-browser-terminal-mcp' - 56 tools
```

CLI çağrı biçimi:

```bash
manus-mcp-cli tool call TOOL_NAME \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"JSON":"INPUT"}'
```

Araç şemasını görmek için:

```bash
manus-mcp-cli tool get browser_navigate_page \
  -s 'Personal Browser & Terminal MCP'
```

### 1.2 Güvenli test dizini

```bash
mkdir -p /tmp/pbt-e2e
printf 'pbt-e2e-fixture\n' > /tmp/pbt-e2e/fixture.txt
```

Desktop Commander izinli dizinleri kısıtlıysa `/tmp/pbt-e2e` yerine izin verilen bir `/home/...` dizini kullanın.

### 1.3 Sayfa kimliği ve UID kuralı

Browser araçlarında `pageId` ve `uid` değerleri sabit değildir. Her testte önce güncel liste/snapshot alın:

```bash
manus-mcp-cli tool call browser_list_pages \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

```bash
manus-mcp-cli tool call browser_take_snapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"verbose":false}'
```

> `browser_take_snapshot` çıktısındaki UID’leri bir sonraki çağrıda kullanın. Eski snapshot’tan alınan UID’ler geçersiz olabilir.

---

## 2. Senaryo A — Temel browser + terminal smoke testi

**Amaç:** Connector’ın iki child MCP’yi başlattığını ve iki namespace’in de çalıştığını doğrulamak.

### Adımlar

```bash
manus-mcp-cli tool call browser_list_pages \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

```bash
manus-mcp-cli tool call browser_new_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"url":"https://example.com","isolatedContext":"pbt-smoke"}'
```

Çıktıdaki yeni `pageId` değerini `PAGE_ID` olarak kullanın:

```bash
PAGE_ID=1
```

```bash
manus-mcp-cli tool call browser_take_snapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"verbose":false}'
```

```bash
manus-mcp-cli tool call browser_evaluate_script \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"function":"() => ({title: document.title, url: location.href})","waitForStableDom":false}'
```

```bash
manus-mcp-cli tool call browser_take_screenshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"filePath":"/tmp/pbt-e2e/example.png","format":"png","fullPage":true}'
```

```bash
manus-mcp-cli tool call terminal_list_directory \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e","depth":2}'
```

```bash
manus-mcp-cli tool call terminal_get_file_info \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/fixture.txt"}'
```

### Başarı ölçütleri

- `browser_list_pages` en az bir sayfa döndürür.
- `example.com` snapshot’ında `Example Domain` görünür.
- Script sonucu `title` ve `url` alanlarını döndürür.
- Screenshot dosyası oluşur.
- Terminal araçları fixture dosyasını listeler ve metadata döndürür.

---

## 3. Senaryo B — Sayfa açma, gezinme, snapshot ve ekran kanıtı

**Amaç:** Navigasyon akışının ve kanıt üretiminin test edilmesi.

```bash
manus-mcp-cli tool call browser_new_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"url":"https://example.com","background":false}'
```

```bash
manus-mcp-cli tool call browser_navigate_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"type":"url","url":"https://example.com","timeout":30000}'
```

```bash
manus-mcp-cli tool call browser_wait_for \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"text":["Example Domain"],"timeout":10000}'
```

```bash
manus-mcp-cli tool call browser_take_snapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"filePath":"/tmp/pbt-e2e/example.snapshot.txt","verbose":true}'
```

```bash
manus-mcp-cli tool call browser_take_screenshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"filePath":"/tmp/pbt-e2e/example.webp","format":"webp","quality":80,"fullPage":true}'
```

```bash
manus-mcp-cli tool call browser_select_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"bringToFront":false}'
```

### Kanıt kontrolü

```bash
manus-mcp-cli tool call terminal_list_directory \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e","depth":1}'
```

---

## 4. Senaryo C — Form, klavye, hover, drag ve dialog araçları

**Amaç:** Etkileşim araçlarını kontrollü bir test sayfasında denemek.

> Form UID’leri ve element UID’leri snapshot’tan alınmalıdır. Aşağıdaki `FORM_UID`, `INPUT_UID`, `BUTTON_UID`, `DRAG_UID` ve `DROP_UID` yer tutucudur.

### Browser sayfasını hazırlama

```bash
manus-mcp-cli tool call browser_new_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"url":"https://httpbin.org/forms/post","isolatedContext":"pbt-form"}'
```

```bash
manus-mcp-cli tool call browser_take_snapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"verbose":true}'
```

### Form doldurma

```bash
manus-mcp-cli tool call browser_fill_form \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"elements":[{"uid":"INPUT_UID","value":"pbt-test"},{"uid":"FORM_UID","value":"true"}],"includeSnapshot":true}'
```

Tek alan için:

```bash
manus-mcp-cli tool call browser_fill \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"uid":"INPUT_UID","value":"pbt-test","includeSnapshot":true}'
```

### Klavye ve fare etkileşimleri

```bash
manus-mcp-cli tool call browser_type_text \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"text":"pbt-keyboard-test","submitKey":"Tab"}'
```

```bash
manus-mcp-cli tool call browser_press_key \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"key":"Control+A","includeSnapshot":false}'
```

```bash
manus-mcp-cli tool call browser_hover \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"uid":"BUTTON_UID","includeSnapshot":true}'
```

```bash
manus-mcp-cli tool call browser_click \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"uid":"BUTTON_UID","includeSnapshot":true}'
```

```bash
manus-mcp-cli tool call browser_drag \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"from_uid":"DRAG_UID","to_uid":"DROP_UID","includeSnapshot":true}'
```

Dialog açan güvenli bir test sayfası kullanıyorsanız:

```bash
manus-mcp-cli tool call browser_handle_dialog \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"action":"dismiss"}'
```

> Dialog testlerinde `accept` veya prompt metni kullanmadan önce sayfanın test sayfası olduğundan emin olun.

---

## 5. Senaryo D — Responsive, network ve console teşhisi

**Amaç:** Bir sayfanın farklı cihaz koşullarındaki davranışını ve browser teşhis verilerini toplamak.

```bash
manus-mcp-cli tool call browser_emulate \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"viewport":"390x844x3,mobile,touch","colorScheme":"dark","networkConditions":"Fast 4G"}'
```

```bash
manus-mcp-cli tool call browser_resize_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"width":390,"height":844}'
```

```bash
manus-mcp-cli tool call browser_navigate_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"type":"reload","ignoreCache":true}'
```

```bash
manus-mcp-cli tool call browser_list_network_requests \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"resourceTypes":["document","script","stylesheet","image"],"pageSize":50}'
```

İstek listesinden gerçek `reqid` alındıktan sonra:

```bash
manus-mcp-cli tool call browser_get_network_request \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"reqid":1,"requestFilePath":"/tmp/pbt-e2e/request.network-request","responseFilePath":"/tmp/pbt-e2e/response.network-response"}'
```

```bash
manus-mcp-cli tool call browser_list_console_messages \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"types":["error","warn"],"includeStackTraces":true}'
```

```bash
manus-mcp-cli tool call browser_get_console_message \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"msgid":1}'
```

Test sonunda emülasyonu sıfırlayın:

```bash
manus-mcp-cli tool call browser_emulate \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"viewport":"","colorScheme":"auto","networkConditions":""}'
```

---

## 6. Senaryo E — Lighthouse, performance trace ve heap snapshot

**Amaç:** Performans ve frontend teşhis araçlarını birlikte çalıştırmak.

```bash
manus-mcp-cli tool call browser_new_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"url":"https://example.com","isolatedContext":"pbt-perf"}'
```

```bash
manus-mcp-cli tool call browser_lighthouse_audit \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":3,"device":"desktop","mode":"navigation","outputDirPath":"/tmp/pbt-e2e/lighthouse"}'
```

```bash
manus-mcp-cli tool call browser_performance_start_trace \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":3,"autoStop":false,"reload":true,"filePath":"/tmp/pbt-e2e/trace.json.gz"}'
```

Trace çalışırken sayfayı test edin; ardından durdurun:

```bash
manus-mcp-cli tool call browser_performance_stop_trace \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":3,"filePath":"/tmp/pbt-e2e/trace-final.json.gz"}'
```

Stop sonucundaki `insightSetId` ve `insightName` değerleriyle:

```bash
manus-mcp-cli tool call browser_performance_analyze_insight \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":3,"insightSetId":"INSIGHT_SET_ID","insightName":"LCPBreakdown"}'
```

Heap snapshot:

```bash
manus-mcp-cli tool call browser_take_heapsnapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":3,"filePath":"/tmp/pbt-e2e/example.heapsnapshot"}'
```

Kanıt dosyalarının metadata’sı:

```bash
manus-mcp-cli tool call terminal_get_file_info \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/trace-final.json.gz"}'
```

---

## 7. Senaryo F — Dosya yaşam döngüsü ve içerik arama

**Amaç:** Desktop Commander’ın güvenli dosya işlemlerini browser sonucu ile birleştirmek.

### Fixture oluşturma

```bash
manus-mcp-cli tool call terminal_create_directory \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report"}'
```

```bash
manus-mcp-cli tool call terminal_write_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report/result.md","content":"# Browser smoke result\n\n- status: PASS\n- source: example.com\n","mode":"rewrite"}'
```

```bash
manus-mcp-cli tool call terminal_read_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report/result.md","offset":0,"length":20}'
```

```bash
manus-mcp-cli tool call terminal_read_multiple_files \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"paths":["/tmp/pbt-e2e/fixture.txt","/tmp/pbt-e2e/report/result.md"]}'
```

```bash
manus-mcp-cli tool call terminal_edit_block \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"file_path":"/tmp/pbt-e2e/report/result.md","old_string":"- status: PASS","new_string":"- status: VERIFIED","expected_replacements":1}'
```

```bash
manus-mcp-cli tool call terminal_move_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"source":"/tmp/pbt-e2e/report/result.md","destination":"/tmp/pbt-e2e/report/result-verified.md"}'
```

### Arama başlatma ve pagination

```bash
manus-mcp-cli tool call terminal_start_search \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e","pattern":"VERIFIED","searchType":"content","literalSearch":true,"maxResults":20}'
```

Çıktıdaki `sessionId` değerini kullanın:

```bash
manus-mcp-cli tool call terminal_get_more_search_results \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"sessionId":"SEARCH_SESSION_ID","offset":0,"length":100}'
```

```bash
manus-mcp-cli tool call terminal_list_searches \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

İşiniz bittiyse:

```bash
manus-mcp-cli tool call terminal_stop_search \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"sessionId":"SEARCH_SESSION_ID"}'
```

---

## 8. Senaryo G — Etkileşimli süreç ve kontrollü sonlandırma

**Amaç:** Süreç başlatma, çıktı okuma, etkileşim ve temiz kapatma akışını test etmek.

```bash
manus-mcp-cli tool call terminal_start_process \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"command":"python3 -i"}'
```

Çıktıdaki PID’yi kullanın:

```bash
manus-mcp-cli tool call terminal_interact_with_process \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pid":PROCESS_ID,"input":"print(2 + 3)","wait_for_prompt":true,"timeout_ms":8000}'
```

```bash
manus-mcp-cli tool call terminal_read_process_output \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pid":PROCESS_ID,"offset":0,"length":50,"timeout_ms":2000}'
```

```bash
manus-mcp-cli tool call terminal_list_sessions \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

```bash
manus-mcp-cli tool call terminal_list_processes \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

Test bitince:

```bash
manus-mcp-cli tool call terminal_force_terminate \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pid":PROCESS_ID}'
```

> `terminal_kill_process` ve `terminal_force_terminate` yalnızca sizin başlattığınız test süreçlerinde kullanılmalıdır.

---

## 9. Senaryo H — Test raporu (Markdown)

**Amaç:** Browser kanıtlarını ve terminal sonuçlarını tek rapora dönüştürmek. PDF üretimi (`terminal_write_pdf`, `.pdf` hedefli `terminal_write_file`) ve PDF/DOCX/Excel okuma emekliye ayrıldı; bu çağrılar `structuredContent.pbt: "retired"` ile reddedilir. Rapor Markdown olarak yazılır.

```bash
manus-mcp-cli tool call terminal_write_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report/test-report.md","content":"# PBT E2E Test Report\n\n## Result\n\n- Browser: PASS\n- Terminal: PASS\n- Environment: isolated test profile\n\n## Evidence\n\n- /tmp/pbt-e2e/example.snapshot.txt\n- /tmp/pbt-e2e/example.png\n- /tmp/pbt-e2e/report/result-verified.md"}'
```

```bash
manus-mcp-cli tool call terminal_read_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report/test-report.md","offset":0,"length":10}'
```

```bash
manus-mcp-cli tool call terminal_get_file_info \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/report/test-report.md"}'
```

---

## 10. Senaryo I — Config ve audit incelemesi

**Amaç:** Çalışan connector’ın salt-okunur yapılandırmasını doğrulamak ve güvenlik/audit kaynağını doğru yerde incelemek.

```bash
manus-mcp-cli tool call terminal_get_config \
  -s 'Personal Browser & Terminal MCP' -i '{}'
```

Legacy Desktop Commander kullanım istatistikleri, promptları ve son çağrı geçmişi PBT'nin güncel public yüzeyinin parçası değildir. Özellikle `terminal_get_recent_tool_calls` yalnız legacy child'ın yerel geçmişini gösterdiği için Native Host çağrılarını ve PBT tarafından reddedilen çağrıları kapsamaz; güncel policy/audit kaynağı PBT-G audit zinciridir. Audit bütünlüğünü gerektiğinde `node guard/cli.mjs verify` ile doğrulayın ve raw/sanitized logları paylaşmadan önce SECURITY.md kurallarına göre gözden geçirin.

`terminal_set_config_value` da PBT'de emeklidir ve doğrudan çağrılsa bile terminal child'a iletilmez.

---

## 11. Senaryo J — Tek komutla güvenli uçtan uca akış

Aşağıdaki akış browser’dan veri okuyup terminal tarafında kanıt dosyası oluşturur. `PAGE_ID` sabit değilse önce `browser_list_pages` ve `browser_new_page` çağrılarını yapın.

```bash
# 1. İzole sayfa aç
manus-mcp-cli tool call browser_new_page \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"url":"https://example.com","isolatedContext":"pbt-e2e-final"}'

# 2. Güncel snapshot al
manus-mcp-cli tool call browser_take_snapshot \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"filePath":"/tmp/pbt-e2e/final.snapshot.txt"}'

# 3. Sayfa başlığını JSON olarak çıkar
manus-mcp-cli tool call browser_evaluate_script \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"function":"() => JSON.stringify({title: document.title, url: location.href})","waitForStableDom":false}'

# 4. Kanıt dizinini listele
manus-mcp-cli tool call terminal_list_directory \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e","depth":2}'

# 5. Kanıt özeti yaz
manus-mcp-cli tool call terminal_write_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/final-result.md","content":"# Final E2E Result\n\nBrowser snapshot and title extraction completed.\n","mode":"rewrite"}'

# 6. Sonuç dosyasını oku
manus-mcp-cli tool call terminal_read_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/final-result.md","offset":0,"length":20}'
```

### Beklenen sonuç

- Browser namespace çağrıları başarılıdır.
- `final.snapshot.txt` oluşur.
- Browser sonucu terminal fixture’ı ile ilişkilendirilebilir.
- Terminal sonucu yeniden okunabilir.
- Hiçbir gerçek kullanıcı verisi veya credential kullanılmaz.

---

## 12. Güncel PBT araç kapsam matrisi

| Kategori | Araçlar | Senaryo |
|---|---|---|
| Browser sayfa yaşam döngüsü | `browser_list_pages`, `browser_new_page`, `browser_select_page`, `browser_close_page` | A, B |
| Browser gezinme ve bekleme | `browser_navigate_page`, `browser_wait_for` | B, J |
| Browser snapshot/görüntü | `browser_take_snapshot`, `browser_take_screenshot`, `browser_resize_page` | A, B, D |
| Browser form/input | `browser_fill`, `browser_fill_form`, `browser_type_text`, `browser_press_key` | C |
| Browser pointer/dialog | `browser_click`, `browser_hover`, `browser_drag`, `browser_handle_dialog` | C |
| Browser upload | `browser_upload_file` | K |
| Browser script/CSS | `browser_evaluate_script`, `browser_get_css_styles` | A, L |
| Browser network | `browser_list_network_requests`, `browser_get_network_request` | D |
| Browser console | `browser_list_console_messages`, `browser_get_console_message` | D |
| Browser emulation | `browser_emulate` | D |
| Browser quality/performance | `browser_lighthouse_audit`, `browser_performance_start_trace`, `browser_performance_stop_trace`, `browser_performance_analyze_insight` | E |
| Browser memory | `browser_take_heapsnapshot` | E |
| Terminal config | `terminal_get_config` | I |
| Terminal file read/write | `terminal_read_file`, `terminal_read_multiple_files`, `terminal_write_file`, `terminal_get_file_info` | F, H, I |
| Terminal filesystem | `terminal_create_directory`, `terminal_move_file`, `terminal_edit_block` | F |
| Terminal search | `terminal_start_search`, `terminal_get_more_search_results`, `terminal_stop_search` | F |
| Terminal processes | `terminal_start_process`, `terminal_read_process_output`, `terminal_interact_with_process`, `terminal_list_sessions` | G |
| Terminal process control | `terminal_force_terminate` | G |

### K. Upload testi

`browser_upload_file` için dosya yolu browser child’ın çalıştığı ortamda bulunmalıdır. Önce test dosyası oluşturun, ardından snapshot’tan file input UID’sini alın:

```bash
manus-mcp-cli tool call terminal_write_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"path":"/tmp/pbt-e2e/upload.txt","content":"upload-fixture","mode":"rewrite"}'
```

```bash
manus-mcp-cli tool call browser_upload_file \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":2,"uid":"FILE_INPUT_UID","filePaths":["/tmp/pbt-e2e/upload.txt"],"includeSnapshot":true}'
```

Browser ve terminal child’ları farklı container/host üzerinde çalışıyorsa ortak path görünmeyebilir. Bu durumda browser child’ın eriştiği ayrı bir fixture dizini kullanın.

### L. CSS testi

Snapshot’tan bir element UID’si aldıktan sonra:

```bash
manus-mcp-cli tool call browser_get_css_styles \
  -s 'Personal Browser & Terminal MCP' \
  -i '{"pageId":1,"uid":"ELEMENT_UID","pageIdx":0,"pageSize":10}'
```

---

## 13. Başarısızlık teşhis tablosu

| Belirti | Olası neden | Çözüm |
|---|---|---|
| `failed to list tools` | Child process başlatılamadı | `manus-config connector get` ve child stderr’i kontrol edin |
| `Could not find Google Chrome executable` | Browser host’ta Chrome yok | Chromium executable yolunu `PBT_CHROME_ARGS` ile tanımlayın veya browser bridge kullanın |
| `Connection closed` | Child process erken kapandı | Upstream paket sürümünü sabitleyin; `npm`/Node sürümünü kontrol edin |
| `Unknown tool namespace` | Prefix yanlış | Browser için `browser_`, terminal için `terminal_` kullanın |
| `UID not found` | Eski snapshot UID’si | Yeniden `browser_take_snapshot` çağırın |
| `DENIED` veya `NOT_FOUND` | Desktop Commander path kısıtı | Mutlak ve izin verilen path kullanın |
| Upload path bulunamadı | Browser ve terminal farklı hostta | Browser hostta fixture oluşturun |
| Trace sonucu boş | Trace erken durdu veya sayfa yüklenmedi | Önce navigate, sonra `performance_start_trace`, ardından stop kullanın |

---

## 14. Test raporu şablonu

Her koşu sonunda aşağıdaki özeti doldurun:

```markdown
# PBT E2E Run

- Date:
- Connector: Personal Browser & Terminal MCP
- Browser profile: isolated / dedicated / remote bridge
- Browser pageId:
- MCP tool count:
- Browser smoke: PASS / FAIL
- Terminal smoke: PASS / FAIL
- Navigation and snapshot: PASS / FAIL
- Form/input: PASS / FAIL / NOT RUN
- Network/console: PASS / FAIL / NOT RUN
- Lighthouse/trace: PASS / FAIL / NOT RUN
- File/search/process: PASS / FAIL
- Evidence directory:
- Known limitations:
```

## 15. Güvenlik kapatma kontrolü

- [ ] Gerçek credential kullanılmadı.
- [ ] Üretim Chrome profili kullanılmadı.
- [ ] Remote debugging yalnızca loopback/protected bridge üzerinde.
- [ ] Test süreçleri sonlandırıldı.
- [ ] Geçici fixture’lar temizlendi veya saklanma amacı belgelendi.
- [ ] `terminal_set_config_value` test sırasında kullanılmadı.
- [ ] Network request çıktılarında cookie/token raporlanmadı.
- [ ] Screenshot ve snapshot dosyalarında kişisel veri bulunmuyor.

Temizlik:

```bash
rm -rf /tmp/pbt-e2e
```
