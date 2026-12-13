# Belge Tara 8.2

- Tamamı cihazda çalışan PWA; taranan görüntüler sunucuya yüklenmez.
- Yatay kaydırılan sayfa kartları ve altta sabit yatay PDF sayfa şeridi.
- Alt küçük ön izleme şeridindeki tutamaçtan sürükleyerek yeniden sıralama; sayfa kartında silme, otomatik algılama, kırpma ve filtreleme.
- A4/normal belge ve kimlik kartı için farklı kenar algılama eşikleri.
- Kimlik ön/arka yüzünü aynı A4 sayfasına, 85.6 × 53.98 mm fiziksel boyutta yerleştirme.
- Kimlik sayfası otomatik algılansa bile kullanıcı köşeleri kontrol edip Uygula demeden gerçek boyutlu PDF oluşturmayı engelleme; algılama başarısızsa elle köşe düzeltmesi gerekir.
- Köşe düzenleyicide taban fotoğrafı sabit canvas'ta, işaretçiler ayrı canvas katmanında çizilir; sürükleme sırasında tam fotoğraf yeniden çizilmez.
- IndexedDB taslağı yerel cihazda saklar. İş bitince "Bitir ve sil" ile temizlenebilir.

Not: Algılama fotoğrafın netliğine, kontrasta ve belge çevresindeki zemine bağlıdır. Kimlik algılama her görüntüde kusursuz olamaz; elle düzeltme yedeği vardır. Gerçek iPhone/Safari, kamera, paylaşım ve yazdırma testleri ayrıca yapılmalıdır.

Yeni sürüm yayınlarken `sw.js` içindeki `VERSION` değerini değiştirin.
