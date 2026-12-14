# Decision Log – Mirra Photos

### 1. Păstrarea proiectului inițial
Am decis să continui cu site-ul Mirra Photos în loc să încep un proiect nou. Aveam deja partea vizuală realizată și am considerat că merită să îl dezvolt.

### 2. Păstrarea JavaScript
Am ales să folosesc Node.js și Express deoarece lucrasem deja cu JavaScript la site și nu voiam să schimb complet tehnologiile.

### 3. Separarea utilizatorilor pe roluri
Am ales să existe trei tipuri de conturi: client, fotograf și administrator. Fiecare are funcționalități diferite, în funcție de ce trebuie să facă în aplicație.

### 4. Gestionarea fotografilor de către administrator
Inițial puteam permite clienților să aleagă singuri fotograful, dar am preferat ca administratorul să facă atribuirea. Mi se pare mai practic pentru organizarea evenimentelor.

### 5. Adăugarea panoului de administrare
Am decis să existe o interfață separată pentru administrare, ca să pot gestiona serviciile și programările mai ușor.

### 6. Exportul programărilor
Am adăugat exportul CSV deoarece mi s-a părut util să pot deschide și organiza programările în Excel.

### 7. Verificarea performanței
Am decis să testez aplicația și cu mai multe cereri simultane, nu doar prin accesarea paginilor în browser, pentru a vedea cum se comportă.