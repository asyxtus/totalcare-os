// lib/docs/content.ts
//
// The actual documentation. Structured as articles grouped into sections,
// each article scoped to the roles that need it. Content is workflow-first
// ("when X happens, do this") not feature-first ("this button does Y").
//
// Adding a new article: add an entry here with the right roles array.
// The docs page automatically includes it in those roles' view.

import type { StaffRole } from '@/lib/types'

export interface DocArticle {
  id: string
  section: string
  sectionEn: string
  title: string
  titleEn: string
  roles: StaffRole[]
  content: string      // Markdown-style, rendered as structured HTML
  contentEn: string
  tags: string[]       // searchable
}

export const DOC_ARTICLES: DocArticle[] = [

  // ─── GETTING STARTED ──────────────────────────────────────────────────────

  {
    id: 'first-login',
    section: 'Premiers pas', sectionEn: 'Getting started',
    title: 'Première connexion et configuration du profil',
    titleEn: 'First login and profile setup',
    roles: ['admin', 'doctor', 'nurse', 'pharmacist', 'lab_technician', 'receptionist', 'billing_clerk', 'auditor'],
    tags: ['connexion', 'login', 'mot de passe', 'password', 'profil', 'profile', 'langue', 'language', 'thème', 'theme'],
    content: `
Vous recevrez un email d'invitation avec un lien pour définir votre mot de passe. Ce lien expire après 24 heures — demandez un nouvel envoi à votre administrateur si nécessaire.

**Changer la langue et le thème**
En bas du menu latéral gauche, deux commandes permettent de basculer entre Français et English, et entre les thèmes Clair, Sombre ou Système (suit votre appareil). Ce réglage est personnel et s'applique immédiatement à tout l'écran.

**Se déconnecter**
Le lien **Se déconnecter** se trouve en bas du menu latéral (sur ordinateur) ou en appuyant sur votre avatar en haut de l'écran (sur mobile), à côté de votre nom.

**Naviguer dans l'application**
Le menu latéral gauche affiche uniquement les modules auxquels votre rôle a accès — les autres ne sont pas masqués par erreur, vous n'avez simplement pas les droits pour y accéder. Sur mobile, le même menu est accessible en faisant glisser horizontalement la barre du bas.
    `,
    contentEn: `
You will receive an invitation email with a link to set your password. This link expires after 24 hours — ask your administrator to resend it if needed.

**Changing language and theme**
At the bottom of the left sidebar, two controls let you switch between French and English, and between Light, Dark, or System theme (follows your device). This setting is personal and applies immediately across the whole screen.

**Signing out**
The **Sign out** link is at the bottom of the left sidebar (on desktop) or by tapping your avatar at the top of the screen (on mobile), next to your name.

**Navigating the app**
The left sidebar only shows modules your role can access — others aren't hidden by mistake, you simply don't have permission to access them. On mobile, the same navigation is accessible by scrolling the bottom bar horizontally.
    `,
  },

  {
    id: 'multi-role-switching',
    section: 'Premiers pas', sectionEn: 'Getting started',
    title: 'Travailler avec plusieurs rôles',
    titleEn: 'Working with multiple roles',
    roles: ['admin', 'doctor', 'nurse', 'pharmacist', 'lab_technician', 'receptionist', 'billing_clerk', 'auditor'],
    tags: ['rôle', 'role', 'switcher', 'changer de rôle', 'switch role', 'polyvalent', 'multi-role', 'rôle secondaire', 'secondary role'],
    content: `
Dans une petite clinique, une même personne assume souvent plusieurs fonctions — une infirmière qui couvre aussi l'accueil, un médecin qui gère aussi l'administration. Le système permet à un administrateur de vous accorder un **rôle secondaire** en plus de votre rôle principal.

**Comment ça fonctionne**
Vous gardez un seul rôle "actif" à la fois — vous ne cumulez pas les deux à chaque instant, vous **changez de casquette**. Cela évite toute ambiguïté sur ce que vous êtes en train de faire, et chaque action reste soumise aux mêmes contrôles de sécurité que d'habitude.

**Changer de rôle actif**
Si un rôle secondaire vous a été accordé, un menu déroulant apparaît dans le menu latéral (ordinateur) ou dans la barre du haut (mobile), à côté des autres réglages. Il n'apparaît **que** si vous avez réellement plus d'un rôle — si vous ne le voyez pas, c'est que vous n'avez qu'un seul rôle pour le moment.

Sélectionnez le rôle sous lequel vous souhaitez travailler. Le menu de navigation à gauche se met à jour immédiatement pour refléter ce que ce rôle peut voir et faire.

**Demander un rôle secondaire**
Seul un administrateur peut vous accorder un rôle secondaire. Demandez-lui de le faire depuis **Administration** → **Personnel**, sur votre fiche.

**Pour les administrateurs : accorder un rôle secondaire**
Dans **Administration** → **Personnel**, sur la fiche de la personne concernée, cliquez **+ Gérer les rôles supplémentaires**. Une liste de rôles apparaît sous forme de pastilles cliquables — cliquez sur un rôle pour l'accorder, cliquez à nouveau pour le retirer. Cette option n'est pas disponible sur votre propre fiche, pour des raisons de sécurité — un autre administrateur doit vous accorder un rôle supplémentaire, vous ne pouvez pas vous l'accorder vous-même.
    `,
    contentEn: `
In a small clinic, one person often covers more than one function — a nurse who also covers reception, a doctor who also handles administration. An administrator can grant you a **secondary role** in addition to your primary one.

**How it works**
You keep exactly one "active" role at a time — you don't hold both simultaneously, you **switch hats**. This keeps every action unambiguous about what you're doing, and each action stays subject to the same security checks as always.

**Switching your active role**
If a secondary role has been granted to you, a dropdown appears in the left sidebar (desktop) or the top bar (mobile), next to the other settings. It only appears if you actually hold more than one role — if you don't see it, you currently have just the one.

Select the role you want to work as. The left-hand navigation menu updates immediately to reflect what that role can see and do.

**Requesting a secondary role**
Only an administrator can grant you a secondary role. Ask them to do so from **Administration** → **Staff**, on your entry.

**For administrators: granting a secondary role**
In **Administration** → **Staff**, on the relevant person's entry, click **+ Manage additional roles**. A list of roles appears as clickable pills — click a role to grant it, click again to remove it. This option isn't available on your own entry, for security reasons — another administrator has to grant you an additional role, you can't grant it to yourself.
    `,
  },

  // ─── RECEPTION ────────────────────────────────────────────────────────────

  {
    id: 'reception-walkin',
    section: 'Réception', sectionEn: 'Reception',
    title: 'Accueillir un patient qui se présente à la réception',
    titleEn: 'Checking in a walk-in patient',
    roles: ['receptionist', 'admin', 'nurse', 'doctor'],
    tags: ['checkin', 'check-in', 'visite', 'visit', 'enregistrer', 'register', 'comptant', 'cash', 'paiement', 'payment'],
    content: `
**Rôle de la réception**
La réception identifie le patient, crée ou retrouve son dossier, démarre la visite et prépare le parcours administratif. La réception ne doit pas retarder le triage ou la consultation pour encaisser un paiement de routine.

**Enregistrer un patient et démarrer une visite**
1. Ouvrez **Patients** et recherchez par nom, code patient ou téléphone.
2. Créez le dossier si nécessaire. Vérifiez l'identité et la catégorie de paiement.
3. Sur la fiche patient, sélectionnez le type de consultation et le médecin, puis cliquez **Démarrer la visite**.
4. Préparez les informations de facturation disponibles. Le patient peut ensuite poursuivre vers le triage et la consultation selon le flux opérationnel de la clinique.

**Encaissement**
L'encaissement effectif est réalisé dans **Facturation / Billing** par le personnel autorisé. Ne marquez jamais un paiement comme reçu simplement parce qu'une facture a été préparée, qu'un patient a déclaré avoir payé ou qu'une référence Mobile Money a été saisie. Le paiement doit apparaître comme enregistré dans le système.

**Urgence et paiement différé**
Ne retardez jamais la prise en charge urgente pour un paiement préalable. Le motif d'urgence et les frais non réglés restent traçables pour régularisation ultérieure.

**Si le paiement ou la transition semble bloqué**
Actualisez la page et vérifiez le compte patient / la file de facturation avant toute nouvelle tentative. Ne créez pas une deuxième visite ou un deuxième paiement pour corriger un écran qui n'a pas été actualisé.
`,
    contentEn: `
**Reception's role**
Reception identifies the patient, creates or finds the patient record, starts the visit and prepares the administrative pathway. Routine payment collection must not delay triage or consultation.

**Register a patient and start a visit**
1. Open **Patients** and search by name, patient code or phone.
2. Create the record if needed. Verify identity and payment category.
3. On the patient record, select the consultation type and doctor, then click **Start visit**.
4. Prepare the available billing information. The patient can then proceed to triage and consultation under the clinic's operational workflow.

**Collecting payment**
Actual collection takes place in **Billing** by authorised staff. Never mark a payment as received merely because an invoice was prepared, a patient says they paid, or a Mobile Money reference was entered. The payment must be recorded in the system.

**Emergency and deferred payment**
Never delay urgent care for upfront payment. The emergency reason and unpaid charges remain traceable for later reconciliation.

**If payment or the visit transition appears stuck**
Refresh the page and check the patient account / billing queue before retrying. Do not create a second visit or payment to correct a screen that has not refreshed.
`,
  },

  {
    id: 'reception-appointments',
    section: 'Réception', sectionEn: 'Reception',
    title: 'Gérer les rendez-vous',
    titleEn: 'Managing appointments',
    roles: ['receptionist', 'admin', 'doctor', 'nurse'],
    tags: ['rendez-vous', 'appointment', 'agenda', 'calendrier', 'calendar', 'annuler', 'cancel', 'absent', 'no-show'],
    content: `
Les rendez-vous se gèrent dans **Réception → Rendez-vous**.

**Créer un rendez-vous**
Cliquez **+ Nouveau rendez-vous**, recherchez le patient, puis renseignez date, heure, durée, médecin et type de consultation si disponibles. Le rendez-vous reste lié au dossier patient.

**À l'arrivée**
Cliquez **Enregistrer l'arrivée**. Le rendez-vous passe au statut **arrived** et le check-in peut reprendre les informations déjà sélectionnées.

**Annulation et absence**
Une annulation est enregistrée avec son motif et ne doit pas être supprimée. Pour les obligations de suivi clinique, le système détecte un rendez-vous manqué lorsque le rendez-vous reste au statut programmé plus de deux heures après l'heure prévue. Cette détection marque l'obligation comme manquée, mais ne la clôture pas. Contactez le patient et documentez la suite.

**Important**
Un rendez-vous réservé ne signifie pas que le suivi clinique est terminé. Seule une consultation de retour complétée permet de clôturer une obligation comme réalisée.
`,
    contentEn: `
Appointments are managed in **Reception → Appointments**.

**Create an appointment**
Click **+ New appointment**, find the patient, then enter date, time, duration, doctor and consultation type where available. The appointment remains linked to the patient record.

**When the patient arrives**
Click **Check in arrival**. The appointment moves to **arrived**, and check-in can reuse the information already selected.

**Cancellation and missed appointments**
A cancellation is retained with its reason; do not delete it. For clinical follow-up obligations, the system detects a missed appointment when it remains scheduled more than two hours after its planned time. Detection marks the obligation as missed but does not close it. Contact the patient and document the next step.

**Important**
Booking an appointment does not mean clinical follow-up is complete. Only a completed return consultation can close an obligation as completed.
`,
  },

  // ─── PATIENTS ─────────────────────────────────────────────────────────────

  {
    id: 'patients-new',
    section: 'Patients', sectionEn: 'Patients',
    title: 'Créer et gérer les dossiers patients',
    titleEn: 'Creating and managing patient records',
    roles: ['receptionist', 'admin', 'doctor', 'nurse'],
    tags: ['nouveau patient', 'new patient', 'fiche', 'record', 'CNI', 'assurance', 'insurance', 'doublons', 'duplicates'],
    content: `
**Créer un nouveau patient**
Cliquez **Nouveau patient** en haut de la liste Patients. Les champs obligatoires sont : nom complet, et au moins un indicateur d'âge (date de naissance ou âge estimé). Le numéro CNI est fortement recommandé quand disponible — il permet la détection de doublons.

**Détection de doublons**
Si un patient avec le même numéro CNI existe déjà dans la clinique, l'enregistrement s'arrête et affiche le nom et le code du patient existant. Vous avez trois options :
- **Ouvrir le dossier existant** — si c'est bien le même patient
- **Créer quand même** — pour les cas légitimes (même CNI partagé dans une famille, carte refaite)
- **Annuler** — pour corriger le numéro

**Patients couverts par une assurance**
Le formulaire d'assurance n'apparaît que si vous changez d'abord la **Catégorie de paiement** — elle est réglée sur "Comptant" par défaut. Changez-la en "Régime employeur", "CNPS" ou "Assurance privée" pour faire apparaître le formulaire de couverture. Sélectionnez l'assureur (doit être configuré dans Facturation → Assurance ; il n'apparaît dans la liste que s'il correspond au type de catégorie choisi), entrez le numéro de police et le titulaire si différent du patient.

**Rechercher un patient**
La barre de recherche filtre par nom, code patient (ex. PAT-0042) ou numéro de téléphone. La recherche est instantanée dès 2 caractères.
    `,
    contentEn: `
**Creating a new patient**
Click **New patient** at the top of the Patients list. Required fields are: full name, and at least one age indicator (date of birth or estimated age). The national ID number is strongly recommended when available — it enables duplicate detection.

**Duplicate detection**
If a patient with the same national ID already exists in the clinic, registration stops and shows the existing patient's name and code. You have three options:
- **Open existing record** — if it's the same patient
- **Create anyway** — for legitimate cases (shared ID within a family, replacement card)
- **Cancel** — to correct the number

**Insurance-covered patients**
The coverage form only appears once you change the **Payment category** first — it defaults to "Cash". Change it to "Employer scheme", "CNPS", or "Private insurance" to reveal the coverage form. Select the insurer (must be configured in Billing → Insurance; it only appears in the list if it matches the category type you chose), enter the policy number and policyholder name if different from the patient.

**Searching for a patient**
The search bar filters by name, patient code (e.g. PAT-0042), or phone number. Search is instant from 2 characters.
    `,
  },

  // ─── CLINICAL ─────────────────────────────────────────────────────────────

  {
    id: 'triage-workflow',
    section: 'Clinique', sectionEn: 'Clinical',
    title: 'Effectuer un triage',
    titleEn: 'Performing triage',
    roles: ['nurse', 'admin', 'doctor'],
    tags: ['triage', 'constantes', 'vitals', 'tension', 'bp', 'température', 'temperature', 'SpO2', 'poids', 'weight'],
    content: `
Le triage est accessible depuis la file d'attente infirmière. Cliquez **Triage** sur le patient concerné.

**Saisir les constantes**
Tension systolique et diastolique, pouls, température, SpO2, fréquence respiratoire, poids et taille. Aucun champ n'est obligatoire — renseignez ce qui est disponible et pertinent pour la consultation.

**Valeurs critiques**
Si une valeur dépasse les seuils critiques configurés (ex. SpO2 < 85%, tension > 180/120), l'application affiche une alerte avant de continuer. Vous devez explicitement confirmer avoir pris connaissance des valeurs critiques — cette confirmation est enregistrée dans le journal d'audit pour la traçabilité.

**Évaluation infirmière**
Après les constantes, renseignez le motif de consultation, les antécédents médicaux pertinents et le contexte social. Ces informations seront visibles par le médecin lors de la consultation.

**Finaliser le triage**
Cliquez **Terminer le triage**. Le patient passe automatiquement dans la file d'attente médecin.
    `,
    contentEn: `
Triage is accessible from the nursing queue. Click **Triage** on the relevant patient.

**Recording vital signs**
Systolic and diastolic BP, pulse, temperature, SpO2, respiratory rate, weight and height. No field is mandatory — record what is available and relevant for the consultation.

**Critical values**
If a value exceeds the configured critical thresholds (e.g. SpO2 < 85%, BP > 180/120), the app displays an alert before continuing. You must explicitly confirm you have reviewed the critical values — this confirmation is recorded in the audit log for traceability.

**Nursing assessment**
After vitals, fill in the chief complaint, relevant medical history, and social context. This information will be visible to the doctor during consultation.

**Completing triage**
Click **Complete triage**. The patient automatically moves to the doctor queue.
    `,
  },

  {
    id: 'consultation-workflow',
    section: 'Clinique', sectionEn: 'Clinical',
    title: 'Conduire une consultation (SOAP)',
    titleEn: 'Conducting a consultation (SOAP)',
    roles: ['doctor', 'admin'],
    tags: ['consultation', 'SOAP', 'diagnostic', 'diagnosis', 'ordonnance', 'prescription', 'ICD', 'CIM-10', 'laboratoire', 'lab', 'admission', 'saisie libre', 'free text'],
    content: `
La consultation utilise le format SOAP : Subjectif, Objectif, Évaluation, Plan.

**Modèle de consultation**
Choisissez un modèle (Maladies courantes, Prénatal, Suivi de l'enfant, Examen annuel) pour pré-remplir les champs avec des guides de saisie adaptés. Vous pouvez toujours modifier le contenu librement.

**Ordonnance**
Ajoutez des médicaments depuis le stock de la pharmacie (recherche par nom), ou en **saisie libre** pour tout ce que la pharmacie n'a pas — rupture de stock ou médicament simplement hors catalogue. Pour chaque médicament : dose, fréquence, durée, quantité. Le système vérifie les allergies connues du patient et affiche une alerte si un médicament correspond à une allergie déclarée.

Quand un médicament sélectionné dans le stock est épuisé, un lien **"Prescrire quand même (saisie libre)"** apparaît directement sous son nom — cliquez dessus pour basculer cette ligne en saisie libre sans perdre ce que vous aviez déjà commencé à taper. Le bouton **"Saisie libre (hors catalogue)"** en haut de chaque carte médicament fait la même bascule à tout moment, même pour un médicament qui n'est pas en rupture. Un médicament en saisie libre n'est jamais déduit du stock — le patient l'achètera ailleurs.

**Examens de laboratoire**
Cochez les bilans ou tests à prescrire. Ils apparaîtront immédiatement dans la file du laboratoire. Vous pouvez aussi saisir des examens externes (IRM, biopsie) en texte libre — ceux-ci ne génèrent pas de frais dans le système.

**Code CIM-10**
Le champ de diagnostic accepte un code CIM-10 optionnel. Ce code s'imprime sur le compte-rendu et est transmis si une demande de prise en charge assurance est émise.

**Admettre le patient**
Cochez **Admettre le patient** pour déclencher le processus d'admission hospitalière. Renseignez le motif d'admission. Le service Admissions assignera le lit séparément — la consultation se termine normalement en parallèle.

**Finaliser**
Cliquez **Terminer la consultation**. L'ordonnance est transmise à la pharmacie, les examens au laboratoire. Le patient passe en statut suivant.

**Suivi clinique explicite**
Si un retour est médicalement nécessaire, activez **Créer une obligation de suivi clinique et programmer le rendez-vous**. La date, l'heure, le motif et l'action attendue sont obligatoires. Le rendez-vous est lié à l'obligation et suit la politique tarifaire de suivi de la clinique. Une obligation non honorée reste ouverte dans la file centrale jusqu'à une issue documentée.
    `,
    contentEn: `
The consultation uses the SOAP format: Subjective, Objective, Assessment, Plan.

**Consultation template**
Choose a template (Common illnesses, Antenatal, Well-child, Annual physical) to pre-fill fields with appropriate prompts. You can always modify the content freely.

**Prescription**
Add medications from pharmacy stock (search by name), or via **manual entry** for anything the pharmacy doesn't have — out of stock, or simply not in the catalog. For each medication: dose, frequency, duration, quantity. The system checks the patient's known allergies and displays an alert if a medication matches a declared allergy.

When a medication selected from stock is out of stock, a **"Prescribe anyway (type manually)"** link appears directly under its name — click it to switch that row to manual entry without losing anything you'd already typed. The **"Type manually (not in catalog)"** button at the top of each medication card makes the same switch at any time, even for a medication that isn't out of stock. A manually-entered medication is never deducted from stock — the patient will buy it elsewhere.

**Laboratory tests**
Check the panels or tests to order. They will immediately appear in the laboratory queue. You can also enter external tests (MRI, biopsy) as free text — these do not generate charges in the system.

**ICD-10 code**
The diagnosis field accepts an optional ICD-10 code. This code prints on the consultation report and is passed along if an insurance pre-authorisation is requested.

**Admitting the patient**
Check **Admit patient** to trigger the hospital admission process. Fill in the reason for admission. The Admissions department will assign the bed separately — the consultation finishes normally in parallel.

**Completing the consultation**
Click **Complete consultation**. The prescription goes to pharmacy, the tests go to the laboratory. The patient moves to the next status.

**Explicit clinical follow-up**
When a return is medically required, enable **Create a clinical follow-up obligation and schedule the appointment**. Date, time, reason and expected action are required. The appointment is linked to the obligation and follows the clinic's follow-up fee policy. An unattended obligation remains open in the central queue until a documented outcome is recorded.
    `,
  },

  // ─── PHARMACY ─────────────────────────────────────────────────────────────

  {
    id: 'pharmacy-dispensing',
    section: 'Pharmacie', sectionEn: 'Pharmacy',
    title: 'Dispenser une ordonnance',
    titleEn: 'Dispensing a prescription',
    roles: ['pharmacist', 'admin'],
    tags: ['dispenser', 'dispense', 'ordonnance', 'prescription', 'lot', 'batch', 'stock', 'FIFO', 'témoin', 'witness'],
    content: `
**Trouver l'ordonnance à dispenser**
Ouvrez **Pharmacie** → **Dispensation**. Les ordonnances en attente apparaissent à gauche. Cliquez sur l'une d'elles pour voir le détail à droite.

**Dispenser article par article**
Pour chaque médicament de l'ordonnance, cliquez **Délivrer**. Le système propose les lots disponibles en ordre FIFO (le plus proche de la péremption en premier). Entrez la quantité à délivrer et le prix unitaire (pré-rempli depuis le stock). Un **témoin** doit être sélectionné pour les substances contrôlées.

Un médicament prescrit en **saisie libre** (hors catalogue ou en rupture au moment de la consultation) n'apparaît pas dans cette file — il n'y a rien à dispenser depuis le stock, le patient l'achète ailleurs.

**Sécurité MAR**
Si un médicament est admis (patient hospitalisé), il ne peut pas être marqué "Administré" dans la feuille MAR tant que la pharmacie n'a pas dispensé au moins la quantité administrée. Ce contrôle est automatique.

**Stock insuffisant**
Si le stock est insuffisant pour une quantité demandée, dispensez ce qui est disponible. Le reliquat restera en attente. Pensez à créer une commande fournisseur pour réapprovisionner.

**Imprimer l'étiquette**
Après dispensation, un lien **Imprimer l'étiquette** apparaît sur chaque article. L'étiquette inclut le nom du patient, le médicament, la posologie et les instructions.
    `,
    contentEn: `
**Finding the prescription to dispense**
Open **Pharmacy** → **Dispensing**. Pending prescriptions appear on the left. Click one to see the detail on the right.

**Dispensing item by item**
For each medication in the prescription, click **Dispense**. The system proposes available batches in FIFO order (closest to expiry first). Enter the quantity to dispense and unit price (pre-filled from stock). A **witness** must be selected for controlled substances.

A medication prescribed via **manual entry** (not in the catalog, or out of stock at the time of the consultation) does not appear in this queue — there's nothing to dispense from stock, the patient buys it elsewhere.

**MAR safety**
If a medication is for an admitted patient, it cannot be marked "Administered" in the MAR sheet until the pharmacy has dispensed at least the administered quantity. This check is automatic.

**Insufficient stock**
If stock is insufficient for a requested quantity, dispense what is available. The remainder will stay pending. Remember to create a supplier order to restock.

**Printing the label**
After dispensing, a **Print label** link appears on each item. The label includes the patient name, medication, dosage, and instructions.
    `,
  },

  {
    id: 'pharmacy-stock',
    section: 'Pharmacie', sectionEn: 'Pharmacy',
    title: 'Gérer le stock et les approvisionnements',
    titleEn: 'Managing stock and procurement',
    roles: ['pharmacist', 'admin'],
    tags: ['inventaire', 'inventory', 'stock', 'commande', 'order', 'fournisseur', 'supplier', 'réception', 'receiving', 'péremption', 'expiry', 'ajustement', 'adjustment'],
    content: `
**Inventaire et seuils**
L'écran **Inventaire** affiche tous les produits avec leur stock actuel, leur seuil de réapprovisionnement et leur statut. Les produits en stock faible (sous le seuil) ou épuisés sont filtrables via les boutons en haut.

**Modifier un produit**
Cliquez le crayon ✎ sur un produit pour ouvrir le formulaire d'édition en ligne. Tous les champs (nom, classe thérapeutique, forme, unité, code-barres, prix, seuil) sont modifiables ensemble. L'unité (ex. flacon, boîte, comprimé) est obligatoire — un produit sans unité ne peut pas être enregistré.

**Créer une commande fournisseur**
Dans **Commandes**, cliquez **+ Nouvelle commande**. Sélectionnez le fournisseur, ajoutez les produits et quantités souhaitées. La commande est d'abord en brouillon — validez-la puis marquez-la **Envoyée** quand elle part chez le fournisseur.

**Réceptionner une livraison**
Dans **Réception**, créez une réception liée à la commande (ou en réception directe). Pour chaque article livré, renseignez le numéro de lot, la date de péremption et la quantité reçue. Le stock est mis à jour immédiatement à la validation.

**Ajuster le stock manuellement**
Allez dans **Ajustements**. Sélectionnez le lot à ajuster, entrez la quantité (positive pour ajouter, negative pour retirer) et un motif obligatoire. Tous les ajustements sont tracés dans le journal d'audit.

**Rappel de lot**
Si un lot est défectueux ou contaminé, allez dans **Rappels** et initiez un rappel. Le système identifie automatiquement les patients qui ont reçu ce lot et génère la liste de contact. Les ventes au comptoir anonymes (sans patient lié) sont signalées séparément.
    `,
    contentEn: `
**Inventory and thresholds**
The **Inventory** screen shows all products with their current stock, reorder threshold, and status. Products with low stock (below threshold) or out of stock are filterable via the buttons at the top.

**Editing a product**
Click the pencil ✎ on a product to open the inline edit form. All fields (name, drug class, dosage form, unit, barcode, price, threshold) are editable together. Unit (e.g. vial, box, tablet) is required — a product without a unit cannot be saved.

**Creating a supplier order**
In **Orders**, click **+ New order**. Select the supplier, add the desired products and quantities. The order starts as a draft — validate it then mark it **Sent** when it leaves for the supplier.

**Receiving a delivery**
In **Receiving**, create a receipt linked to the order (or as a direct receipt). For each delivered item, enter the batch number, expiry date, and received quantity. Stock is updated immediately on validation.

**Manual stock adjustment**
Go to **Adjustments**. Select the batch to adjust, enter the quantity (positive to add, negative to remove) and a mandatory reason. All adjustments are traced in the audit log.

**Batch recall**
If a batch is defective or contaminated, go to **Recalls** and initiate a recall. The system automatically identifies patients who received this batch and generates the contact list. Anonymous counter sales (without a linked patient) are flagged separately.
    `,
  },

  // ─── LABORATORY ───────────────────────────────────────────────────────────

  {
    id: 'lab-workflow',
    section: 'Laboratoire', sectionEn: 'Laboratory',
    title: 'Traiter les examens de laboratoire',
    titleEn: 'Processing laboratory tests',
    roles: ['lab_technician', 'admin', 'doctor'],
    tags: ['labo', 'lab', 'résultats', 'results', 'valider', 'verify', 'anormal', 'abnormal', 'critique', 'critical', 'bilan', 'panel', 'photo', 'pièce jointe', 'attachment', 'terminés', 'completed'],
    content: `
**File active et examens terminés**
La file active affiche les examens qui nécessitent encore une action. Les examens terminés restent consultables dans l'historique. Les examens d'un même patient sont regroupés par demande.

**Prélèvement et résultats**
Marquez le prélèvement lorsque l'échantillon est collecté. Saisissez les résultats numériques ou qualitatifs, ou joignez le compte-rendu de l'analyseur lorsque cette méthode est adaptée. Les valeurs sont comparées aux plages de référence configurées et peuvent être signalées comme anormales ou critiques.

**Terminer un examen**
Enregistrez les résultats puis utilisez l'action de fin d'examen. Le flux courant ne demande pas une étape de validation manuelle supplémentaire pour chaque résultat de routine. Vérifiez toujours l'exactitude des valeurs avant de terminer l'examen.

**Résultats anormaux et critiques**
Les résultats anormaux/critique alimentent le module **Résultats cliniques**. Le médecin prescripteur en est le responsable initial; le service central constitue le recours si aucun responsable valide n'est disponible. Les résultats critiques exigent une escalade immédiate et une communication clinique documentée. Le système conserve le suivi de la revue, des tentatives de contact et de la clôture.

**Examens externes**
Les examens externes ne sont pas traités dans la file des analyses internes. Joignez le compte-rendu externe au dossier patient lorsque disponible.
`,
    contentEn: `
**Active queue and completed tests**
The active queue shows tests that still need action. Completed tests remain available in history. Tests for the same patient are grouped by order.

**Specimens and results**
Mark a specimen as collected when it is taken. Enter numeric or qualitative results, or attach the analyser report where appropriate. Values are compared with configured reference ranges and may be flagged abnormal or critical.

**Completing a test**
Save the results and use the completion action. The current routine workflow does not require an additional manual verification step for every routine result. Always check the values carefully before completing the test.

**Abnormal and critical results**
Abnormal/critical results feed the **Clinical Results** module. The ordering doctor is the initial owner; the central team is the fallback when no eligible owner is available. Critical results require immediate escalation and documented clinical communication. The system tracks review, contact attempts and closure.

**External tests**
External investigations are not processed in the in-house laboratory queue. Attach the external report to the patient record when available.
`,
  },

  // ─── INPATIENT ────────────────────────────────────────────────────────────

  {
    id: 'admissions-workflow',
    section: 'Hospitalisations', sectionEn: 'Inpatient',
    title: "Gérer les admissions et les sorties",
    titleEn: 'Managing admissions and discharges',
    roles: ['nurse', 'doctor', 'admin'],
    tags: ['admission', 'hospitalisation', 'inpatient', 'lit', 'bed', 'sortie', 'discharge', 'service', 'ward', 'transfert', 'transfer'],
    content: `
**Admission et lit**
Une demande d'admission créée par le médecin apparaît dans **Admissions**. Le personnel autorisé confirme l'admission, le service et le lit. Les transferts doivent être enregistrés au moment où le patient change réellement de service ou de lit.

**Soins hospitaliers**
Le dossier d'hospitalisation regroupe les médicaments (MAR), les signes vitaux, les notes de visite, les examens de laboratoire et les tâches de soins. Les prescriptions destinées à la pharmacie doivent être suivies jusqu'à leur délivrance; la délivrance est distincte de l'administration au patient.

**Facturation des nuits**
L'hébergement est facturé par nuit calendaire à minuit, selon le service occupé à cet instant, dans le fuseau **Africa/Douala**. Le traitement automatique est planifié à 00 h 05, avec rattrapage des nuits éligibles en cas de retard. Un transfert avant minuit applique le tarif du nouveau service; un transfert après minuit applique celui du service occupé à minuit.

Les tarifs de chambre et de soins infirmiers sont figés pour chaque période d'occupation. Un changement de tarif s'applique aux nouvelles admissions ou aux nouveaux transferts, pas rétroactivement à une période déjà commencée.

**Sortie**
La sortie réconcilie les nuits éligibles jusqu'à la date de sortie, clôt l'occupation du lit et libère le lit. Vérifiez le compte courant et les soldes avant de finaliser les documents de sortie.
`,
    contentEn: `
**Admission and bed assignment**
A doctor-created admission request appears in **Admissions**. Authorised staff confirm the admission, ward and bed. Transfers must be recorded when the patient actually changes ward or bed.

**Inpatient care**
The inpatient record brings together medications (MAR), vital signs, round notes, laboratory tests and care tasks. Prescriptions sent to pharmacy must be tracked through dispensing; dispensing is separate from administration to the patient.

**Nightly accommodation billing**
Accommodation is billed per calendar night at midnight, based on the ward occupied at that instant, in the **Africa/Douala** timezone. The automated job is scheduled for 00:05 and catches up eligible nights if delayed. A transfer before midnight uses the new ward tariff; a transfer after midnight uses the ward occupied at midnight.

Room and nursing tariffs are snapshotted for each occupancy interval. A tariff change applies to new admissions or transfers, not retroactively to an interval already in progress.

**Discharge**
Discharge reconciles eligible nights through the discharge date, closes the bed-occupancy interval and frees the bed. Review the running account and balances before finalising discharge documents.
`,
  },

  // ─── BILLING ──────────────────────────────────────────────────────────────

  {
    id: 'billing-workflow',
    section: 'Facturation', sectionEn: 'Billing',
    title: 'Gérer les paiements et la caisse',
    titleEn: 'Managing payments and the cashier',
    roles: ['billing_clerk', 'receptionist', 'admin'],
    tags: ['facturation', 'billing', 'paiement', 'payment', 'acompte', 'deposit', 'caisse', 'cashier', 'shift', 'service', 'assurance', 'insurance', 'remise', 'discount'],
    content: `
**Rôle de la facturation**
Le module **Facturation** est responsable de l'encaissement réel, de l'affectation des paiements, des soldes patients et assureurs, des réclamations d'assurance et de la réconciliation de caisse.

**Encaisser un paiement**
1. Ouvrez la file de facturation et identifiez le patient et les frais concernés.
2. Vérifiez le montant restant dû et la part patient. Pour une prise en charge, vérifiez séparément la part assureur.
3. Sélectionnez le mode de paiement et saisissez la référence de transaction lorsqu'elle est disponible.
4. Confirmez l'encaissement. Vérifiez ensuite le paiement et ses affectations dans le compte patient.

**Frais non facturés**
Un frais non facturé reste une obligation financière traçable, mais n'est pas une preuve de paiement. N'ajoutez pas un deuxième frais ou une facture en double pour le rendre visible. Utilisez le parcours de facturation ou de réconciliation prévu.

**Paiements partiels et soldes**
Le paiement est affecté aux frais concernés. Le solde restant demeure visible. Un paiement partiel ne doit jamais marquer automatiquement le frais comme entièrement payé.

**Assurance**
Les parts patient et assureur sont suivies séparément. Les paiements reçus de l'assureur doivent être enregistrés dans le parcours de réclamation/encaissement assureur, puis affectés à la créance correspondante. Une réclamation soumise n'est pas un paiement reçu.

**Réconciliation de caisse**
À la fin du poste, comparez les montants attendus aux montants réellement comptés, documentez les écarts et soumettez-les à revue. Ne modifiez pas directement les soldes pour faire disparaître un écart.
`,
    contentEn: `
**Billing's role**
The **Billing** module owns actual payment collection, payment allocation, patient and insurer balances, insurance claims and cashier reconciliation.

**Collect a payment**
1. Open the billing queue and identify the patient and charges.
2. Verify the outstanding amount and patient portion. For insured patients, check the insurer portion separately.
3. Select the payment method and enter a transaction reference when available.
4. Confirm collection. Then verify the payment and its allocations in the patient account.

**Uninvoiced charges**
An uninvoiced charge remains a traceable financial obligation; it is not evidence of payment. Do not create a duplicate charge or invoice merely to make it visible. Use the designated billing or reconciliation workflow.

**Partial payments and balances**
Payments are allocated to the relevant charges. The remaining balance stays visible. A partial payment must never automatically mark the full charge as paid.

**Insurance**
Patient and insurer portions are tracked separately. Money received from an insurer must be recorded through the insurer claim/payment workflow and allocated to the relevant receivable. A submitted claim is not a received payment.

**Cashier reconciliation**
At the end of a shift, compare expected totals with the amount actually counted, document variances and submit them for review. Do not directly edit balances to make a variance disappear.
`,
  },

  // ─── ADMINISTRATION ───────────────────────────────────────────────────────

  {
    id: 'admin-setup',
    section: 'Administration', sectionEn: 'Administration',
    title: 'Configurer la clinique (tarifs, services, personnel)',
    titleEn: 'Configuring the clinic (pricing, services, staff)',
    roles: ['admin'],
    tags: ['tarif', 'pricing', 'service', 'personnel', 'staff', 'inviter', 'invite', 'rôle', 'role', 'laboratoire', 'lab', 'hospitalisation', 'ward', 'désactiver', 'deactivate', 'rôle secondaire', 'secondary role'],
    content: `
**Tarifs des services**
Dans **Administration** → onglet **Services**, configurez les types de consultation et leurs tarifs. Chaque service a un code unique (généré automatiquement depuis le nom, modifiable). Les services désactivés n'apparaissent plus dans les formulaires de check-in.

**Catalogue de laboratoire**
L'onglet **Laboratoire** permet de configurer les tests et bilans disponibles pour cette clinique, avec leurs tarifs, les plages de référence normales et les seuils critiques. Chaque clinique a son propre catalogue indépendant.

**Tarifs d'hospitalisation**
L'onglet **Hospitalisation** permet de configurer les tarifs journaliers par service, ainsi qu'un tarif de soins infirmiers commun à tous les services. Ces tarifs s'appliquent automatiquement via la facturation nocturne.

**Gérer le personnel**
L'onglet **Personnel** liste tous les membres actifs. Pour inviter un nouveau membre, cliquez **Inviter** — ils recevront un email avec un lien pour définir leur mot de passe. Vous pouvez changer le rôle principal d'un membre à tout moment. Désactiver un compte révoque immédiatement sa session active (le membre est déconnecté en quelques secondes). Si vous désactivez puis réinvitez la même personne, le système réactive automatiquement son compte existant plutôt que d'échouer sur "adresse déjà utilisée".

**Rôles secondaires**
En plus de son rôle principal, un membre peut se voir accorder un ou plusieurs **rôles secondaires** — utile dans une petite clinique où le personnel est polyvalent (une infirmière qui couvre aussi l'accueil, par exemple). Sur la fiche de la personne, cliquez **+ Gérer les rôles supplémentaires** et sélectionnez les rôles à accorder ou retirer. La personne bascule ensuite elle-même entre ses rôles via le sélecteur dans son propre menu — voir *Travailler avec plusieurs rôles* dans Premiers pas. Vous ne pouvez pas vous accorder de rôle secondaire à vous-même, par sécurité.

**Rôles disponibles**
Chaque rôle donne accès à des modules spécifiques : Réceptionniste (réception, patients, rendez-vous), Médecin (consultation, admissions), Infirmier(ère) (triage, soins, admissions), Pharmacien (pharmacie), Technicien de labo (laboratoire), Agent de facturation (facturation), Auditeur (journal d'audit uniquement), Administrateur (tout).
    `,
    contentEn: `
**Service pricing**
In **Administration** → **Services** tab, configure consultation types and their prices. Each service has a unique code (auto-generated from the name, editable). Deactivated services no longer appear in check-in forms.

**Laboratory catalog**
The **Laboratory** tab lets you configure the tests and panels available for this clinic, with their prices, normal reference ranges, and critical thresholds. Each clinic has its own independent catalog.

**Inpatient pricing**
The **Inpatient** tab lets you configure daily rates per ward, as well as a nursing care rate common to all wards. These rates are applied automatically via nightly billing.

**Managing staff**
The **Staff** tab lists all active members. To invite a new member, click **Invite** — they will receive an email with a link to set their password. You can change a member's primary role at any time. Deactivating an account immediately revokes their active session (the member is logged out within seconds). If you deactivate and later re-invite the same person, the system automatically reactivates their existing account rather than failing on "address already in use".

**Secondary roles**
Beyond their primary role, a staff member can be granted one or more **secondary roles** — useful in a small clinic where staff cover more than one function (a nurse who also covers reception, for instance). On the person's entry, click **+ Manage additional roles** and select roles to grant or remove. The person then switches between their own roles via the selector in their own menu — see *Working with multiple roles* under Getting Started. You cannot grant yourself a secondary role, for security reasons.

**Available roles**
Each role gives access to specific modules: Receptionist (reception, patients, appointments), Doctor (consultation, admissions), Nurse (triage, care, admissions), Pharmacist (pharmacy), Lab Technician (laboratory), Billing Clerk (billing), Auditor (audit log only), Admin (everything).
    `,
  },

  {
    id: 'audit-log',
    section: 'Administration', sectionEn: 'Administration',
    title: 'Comprendre le journal d\'audit',
    titleEn: 'Understanding the audit log',
    roles: ['admin', 'auditor'],
    tags: ['audit', 'journal', 'log', 'traçabilité', 'traceability', 'historique', 'history'],
    content: `
Le journal d'audit enregistre toutes les actions sensibles effectuées dans le système : invitations de personnel, changements de rôle, créations et modifications de tarifs, urgences signalées, sorties de patients, ajustements de stock, et plus encore.

**Accès**
Le journal est visible dans **Administration** → onglet **Journal d'audit**. Le rôle Auditeur y a accès en lecture seule, sans pouvoir modifier quoi que ce soit d'autre dans l'application.

**Filtrer les entrées**
Utilisez le filtre par catégorie (Personnel, Tarifs, Visites, Pharmacie, etc.) ou la barre de recherche pour trouver les événements pertinents. Cliquez **Voir les détails** sur une entrée pour voir les valeurs avant/après (par exemple, l'ancien tarif et le nouveau lors d'une modification de prix).

**Ce qui est tracé**
Chaque entrée indique : qui a effectué l'action, quand, et sur quelle entité. Les actions système (facturation nocturne automatique) apparaissent sans acteur humain.

**Ce qui n'est pas tracé**
Les consultations elles-mêmes (notes SOAP) ne sont pas dans le journal d'audit — elles sont dans le dossier du patient. Le journal couvre les actions administratives et de configuration, pas le contenu clinique.
    `,
    contentEn: `
The audit log records all sensitive actions performed in the system: staff invitations, role changes, price creations and modifications, flagged emergencies, patient discharges, stock adjustments, and more.

**Access**
The log is visible in **Administration** → **Audit Log** tab. The Auditor role has read-only access to it, without being able to modify anything else in the app.

**Filtering entries**
Use the category filter (Staff, Pricing, Visits, Pharmacy, etc.) or the search bar to find relevant events. Click **View details** on an entry to see before/after values (e.g. the old price and the new one when a price was changed).

**What is tracked**
Each entry shows: who performed the action, when, and on which entity. System actions (automatic nightly billing) appear without a human actor.

**What is not tracked**
Consultations themselves (SOAP notes) are not in the audit log — they are in the patient's record. The log covers administrative and configuration actions, not clinical content.
    `,
  },


  // ─── LONGITUDINAL CARE AND EXECUTIVE PERFORMANCE ──────────────────────────

  {
    id: 'clinical-followups',
    section: 'Continuité des soins', sectionEn: 'Continuity of care',
    title: 'Créer et suivre une obligation de suivi clinique',
    titleEn: 'Create and track a clinical follow-up obligation',
    roles: ['doctor', 'admin', 'nurse', 'receptionist'],
    tags: ['suivi', 'follow-up', 'rendez-vous', 'appointment', 'retour', 'missed', 'manqué', 'continuité'],
    content: `
**Créer un suivi depuis la consultation**
Dans l'écran de consultation, activez **Créer une obligation de suivi clinique**. Renseignez la date, l'heure, le motif clinique et l'action attendue. Ces informations sont obligatoires : le système ne transforme pas automatiquement une phrase libre du plan de traitement en obligation.

**Rendez-vous et frais**
Le rendez-vous est créé à partir du flux existant de rendez-vous de suivi. La politique tarifaire de suivi de la clinique est appliquée. Le rendez-vous et l'obligation sont liés au patient et à la consultation source.

**Rendez-vous manqué**
Un rendez-vous lié à une obligation est considéré manqué s'il reste au statut programmé plus de deux heures après l'heure prévue. Les rendez-vous annulés ou marqués comme arrivés ne sont pas considérés manqués. La détection ne clôture jamais l'obligation.

**Clôturer le suivi**
- **Terminé** : sélectionnez une visite de retour ultérieure avec une consultation terminée et documentez le résultat.
- **Patient a refusé** : documentez le refus et son motif.
- **Annulé** : documentez la raison de l'annulation.

Un rendez-vous réservé ou un appel téléphonique ne suffit pas à marquer un suivi clinique comme terminé.

**File centrale**
La file **Suivis cliniques** présente les suivis à venir, en retard et manqués, avec le patient, le responsable, la date et l'action attendue. Les obligations restent ouvertes jusqu'à une issue documentée.
    `,
    contentEn: `
**Create a follow-up from the consultation**
On the consultation screen, enable **Create a clinical follow-up obligation**. Enter the date, time, clinical reason and expected action. These fields are required; the system does not automatically convert free-text treatment plans into obligations.

**Appointment and fee**
The appointment is created through the existing follow-up appointment workflow. The clinic's follow-up fee policy is applied. The appointment and obligation are linked to the patient and source consultation.

**Missed appointment**
An appointment linked to an obligation is considered missed if it remains scheduled more than two hours after its planned time. Cancelled or arrived appointments are not considered missed. Detection never closes the obligation.

**Close the follow-up**
- **Completed**: select a later return visit with a completed consultation and document the outcome.
- **Patient declined**: document the refusal and reason.
- **Cancelled**: document why the follow-up was cancelled.

A booked appointment or phone call alone is not enough to mark clinical follow-up as completed.

**Central queue**
The **Clinical follow-up** queue shows upcoming, overdue and missed obligations with patient, owner, due date and expected action. Obligations remain open until a documented outcome is recorded.
    `,
  },

  {
    id: 'clinical-results-accountability',
    section: 'Continuité des soins', sectionEn: 'Continuity of care',
    title: 'Gérer les résultats anormaux et critiques',
    titleEn: 'Manage abnormal and critical results',
    roles: ['doctor', 'admin', 'nurse', 'lab_technician'],
    tags: ['résultat', 'result', 'anormal', 'abnormal', 'critique', 'critical', 'alerte', 'review', 'communication'],
    content: `
**File Résultats cliniques**
Les résultats anormaux et critiques créent un élément de suivi. Le médecin prescripteur est le responsable initial. Si aucun responsable éligible n'est disponible, l'élément est affecté au circuit central. Les résultats critiques restent visibles dans la file centrale même lorsqu'un médecin leur est affecté.

**Revue clinique**
Le médecin documente l'interprétation, le plan d'action et indique explicitement si une action supplémentaire est nécessaire. Un résultat anormal de routine doit être vérifié par le laboratoire avant la revue clinique. Un résultat critique peut être escaladé avant cette étape.

**Communication au patient**
Enregistrez chaque tentative de contact, son canal, son résultat et les notes utiles. Pour un résultat critique, n'attendez pas une tentative ultérieure si une communication immédiate est nécessaire.

**Clôture**
Une clôture normale exige la revue clinique et la communication requise ou une dérogation documentée. Si le patient refuse une action recommandée, utilisez l'issue **Patient a refusé** et consignez le refus, le résultat clinique, les risques expliqués et les consignes de sécurité.

La visualisation d'un résultat ne signifie pas qu'il a été cliniquement revu, communiqué au patient ou résolu.
    `,
    contentEn: `
**Clinical Results queue**
Abnormal and critical results create an accountability work item. The ordering doctor is the initial owner. If no eligible owner is available, the item is assigned to the central pathway. Critical results remain visible in the central queue even when assigned to a doctor.

**Clinical review**
The doctor documents interpretation and action plan, and explicitly indicates whether further action is required. A routine abnormal result must be verified by the laboratory before clinical review. A critical result can be escalated before that step.

**Patient communication**
Record every contact attempt, its channel, outcome and relevant notes. For a critical result, do not wait for a later attempt if immediate communication is required.

**Closure**
Normal closure requires clinical review and the required communication, or a documented waiver. If the patient declines recommended care, use **Patient declined** and document the refusal, clinical outcome, risks explained and safety-netting.

Viewing a result does not mean it has been clinically reviewed, communicated to the patient or resolved.
    `,
  },

  {
    id: 'patient-timeline',
    section: 'Dossiers patients', sectionEn: 'Patient records',
    title: 'Consulter la chronologie du patient',
    titleEn: 'Use the patient health timeline',
    roles: ['admin', 'doctor', 'nurse', 'receptionist', 'billing_clerk', 'lab_technician', 'pharmacist'],
    tags: ['chronologie', 'timeline', 'historique', 'history', 'dossier', 'patient record'],
    content: `
La **Chronologie du patient** rassemble les événements cliniques et opérationnels déjà enregistrés dans le dossier. Elle réutilise les données sources : elle ne crée pas une deuxième copie des consultations ou des résultats.

**Événements affichés**
Inscription, visites, consultations et diagnostics, constantes, triage, demandes et résultats de laboratoire, examens d'imagerie et rapports, ordonnances, admissions et sorties, rendez-vous et références externes.

**Naviguer**
Les événements sont triés du plus récent au plus ancien. Utilisez les filtres par catégorie pour isoler les consultations, examens, traitements ou hospitalisations. La pagination charge les événements suivants sans dupliquer les entrées déjà affichées.

**Limites**
La chronologie présente les données enregistrées. Elle ne remplace pas la note clinique signée, le rapport original ni la revue des résultats anormaux. Si une donnée attendue manque, vérifiez le module source.
    `,
    contentEn: `
The **Patient Timeline** brings together clinical and operational events already recorded in the patient's chart. It reuses source records; it does not create a second copy of consultations or results.

**Events shown**
Registration, visits, consultations and diagnoses, vital signs, triage, laboratory orders and results, imaging orders and reports, prescriptions, admissions and discharges, appointments and external referrals.

**Navigation**
Events are sorted newest first. Use category filters to isolate consultations, investigations, treatments or admissions. Pagination loads the next events without duplicating entries already shown.

**Limitations**
The timeline presents recorded data. It does not replace the signed clinical note, original report or review of abnormal results. If an expected item is missing, check the source module.
    `,
  },

  {
    id: 'anthropometry-obesity-risk',
    section: 'Prévention et santé métabolique', sectionEn: 'Prevention & metabolic health',
    title: 'Mesurer l’anthropométrie et le risque lié à l’adiposité',
    titleEn: 'Record anthropometry and adiposity-related risk',
    roles: ['admin', 'doctor', 'nurse'],
    tags: ['IMC', 'BMI', 'obésité', 'obesity', 'tour de taille', 'waist', 'hanches', 'hip', 'anthropométrie', 'anthropometry'],
    content: `
**Pendant le triage**
Saisissez le poids et la taille comme auparavant. Ajoutez le tour de taille; le tour de hanches est facultatif. Les mesures sont enregistrées avec les constantes de la visite et restent visibles dans la chronologie du patient. Le système calcule automatiquement l’IMC, le rapport taille/taille, la variation du poids depuis la mesure précédente et, si le tour de hanches est disponible, le rapport taille/hanches.

**Technique**
Mesurez le tour de taille au milieu entre la dernière côte palpable et la crête iliaque, à la fin d’une expiration normale. Utilisez un ruban horizontal, ajusté sans comprimer les tissus. Mesurez le tour de hanches au point de circonférence maximale des fesses. Notez les mesures en centimètres.

**Interprétation**
Les catégories OMS d’IMC adulte sont affichées uniquement à partir de 18 ans : inférieur à 18,5 (insuffisance pondérale), 18,5–24,9 (corpulence normale), 25,0–29,9 (surpoids), 30,0–34,9 (obésité classe I), 35,0–39,9 (classe II), et au moins 40 (classe III). Chez l’enfant et l’adolescent, les seuils adultes ne s’appliquent pas : utiliser un IMC-pour-l’âge selon des références pédiatriques validées. Les ratios sont des indicateurs de dépistage et ne constituent pas un diagnostic. Les seuils de tour de taille doivent tenir compte du sexe, de l’âge et de la population; aucun seuil local n’est présumé par le système.

**Précautions**
Ne pas interpréter une prise de poids pendant la grossesse comme une progression de l’obésité. Interpréter les tendances avec le contexte clinique, l’œdème, l’ascite, l’état nutritionnel et les variations de mesure. Les mesures manquantes ne signifient pas un risque absent. Aucune alerte ne pose automatiquement un diagnostic ou ne déclenche un traitement.
    `,
    contentEn: `
**During triage**
Enter weight and height as usual. Add waist circumference; hip circumference is optional. Measurements are stored with the visit's vital signs and remain visible in the patient's timeline. The system automatically calculates BMI, waist-to-height ratio, weight change since the previous measurement and, when hip circumference is available, waist-to-hip ratio.

**Measurement technique**
Measure waist midway between the lowest palpable rib and the iliac crest at the end of a normal expiration. Keep the tape horizontal and snug without compressing the tissues. Measure hip circumference at the widest part of the buttocks. Record measurements in centimetres.

**Interpretation**
Adult WHO BMI categories are displayed only from age 18: below 18.5 (underweight), 18.5–24.9 (normal range), 25.0–29.9 (overweight), 30.0–34.9 (obesity class I), 35.0–39.9 (class II), and 40 or above (class III). For children and adolescents, adult cut-offs do not apply; use BMI-for-age with validated paediatric references. Ratios are screening indicators, not diagnoses. Waist thresholds must account for sex, age and population; the system does not assume an unvalidated local cut-off.

**Precautions**
Do not interpret gestational weight gain as obesity progression. Interpret trends in clinical context, including oedema, ascites, nutritional status and measurement variation. Missing measurements do not mean absence of risk. No alert automatically diagnoses a condition or initiates treatment.
    `,
  },

  {
    id: 'chronic-care-registry',
    section: 'Continuité des soins', sectionEn: 'Continuity of care',
    title: 'Tenir le registre HTA et diabète',
    titleEn: 'Maintain the hypertension and diabetes registry',
    roles: ['doctor', 'admin', 'nurse'],
    tags: ['HTA', 'hypertension', 'diabète', 'diabetes', 'HbA1c', 'tension', 'BP', 'chronic care'],
    content: `
**Inscrire un patient**
Dans sa fiche, utilisez le **Registre des maladies chroniques** pour inscrire explicitement une hypertension ou un diabète confirmé. Le système ne déduit pas automatiquement un diagnostic à partir d'un texte libre. Un médecin ou un administrateur peut inscrire la maladie et définir les cibles individuelles.

**Enregistrer les mesures**
Pour l'HTA, utilisez la mesure systolique/diastolique déjà saisie dans les constantes de triage ou les signes vitaux hospitaliers : ne la saisissez pas une deuxième fois. Pour le diabète, le tableau de bord récupère automatiquement les résultats HbA1c du laboratoire. Si un résultat externe n'est pas présent dans le laboratoire, un clinicien ou un infirmier autorisé peut le saisir comme mesure externe avec sa source en note obligatoire.

**Comment les taux sont calculés**
- HTA : dernière mesure tensionnelle disponible dans les 90 derniers jours; comparaison aux cibles enregistrées pour le patient.
- Diabète : dernière HbA1c disponible dans les 180 derniers jours; comparaison à la cible HbA1c du patient.
- Les patients sans mesure récente restent dans le dénominateur et ne sont pas comptés comme contrôlés. Le tableau de bord affiche aussi la couverture des mesures.

Les cibles par défaut sont 140/90 mmHg pour la pression artérielle et 7 % pour l'HbA1c. Elles doivent être individualisées par le clinicien selon le contexte du patient. Ces indicateurs soutiennent le suivi de population et ne remplacent pas le jugement clinique.
    `,
    contentEn: `
**Register a patient**
On the patient record, use the **Chronic disease registry** to explicitly register confirmed hypertension or diabetes. The system does not infer a diagnosis from free text. A doctor or administrator can register the condition and set individual targets.

**Record measurements**
For hypertension, use the systolic/diastolic reading already entered in routine triage vitals or inpatient vital signs; do not enter it a second time. For diabetes, the dashboard automatically reads HbA1c results from the laboratory. If an external result is not in the laboratory, an authorised clinician or nurse can record it as an external measurement and document its source in a required note.

**How rates are calculated**
- Hypertension: latest available BP reading within the last 90 days, compared with the patient's recorded targets.
- Diabetes: latest available HbA1c within the last 180 days, compared with the patient's HbA1c target.
- Patients without a recent measurement remain in the denominator and are not counted as controlled. The dashboard also displays measurement coverage.

Default targets are 140/90 mmHg for BP and 7% for HbA1c. Clinicians should individualise these targets to the patient's context. These indicators support population follow-up and do not replace clinical judgement.
    `,
  },

  {
    id: 'patient-experience-feedback',
    section: 'Expérience patient', sectionEn: 'Patient experience',
    title: 'Recueillir le retour d\'expérience du patient',
    titleEn: 'Record patient experience feedback',
    roles: ['admin', 'receptionist', 'nurse', 'billing_clerk'],
    tags: ['satisfaction', 'feedback', 'expérience', 'experience', 'enquête', 'survey'],
    content: `
Après une visite terminée, la réception, les infirmiers, la facturation ou un administrateur peuvent recueillir un retour volontaire depuis la fiche du patient.

**Saisie**
Sélectionnez la visite concernée et demandez une note globale de 1 à 5. Cochez la confirmation de consentement uniquement après accord explicite du patient. Les notes sur le temps d'attente, la communication et la propreté sont facultatives. Le commentaire est facultatif; évitez d'y inscrire des détails médicaux.

Une seule réponse est autorisée par visite. Le tableau de bord affiche la moyenne, le pourcentage de notes positives (4 ou 5 sur 5) et le nombre de réponses. Le nombre de réponses doit toujours être lu avec le volume de visites : les retours volontaires peuvent ne pas représenter tous les patients.
    `,
    contentEn: `
After a completed visit, reception, nursing, billing or an administrator can record voluntary feedback from the patient record.

**Entry**
Select the visit and ask for an overall rating from 1 to 5. Tick the consent confirmation only after the patient explicitly agrees. Ratings for waiting time, communication and cleanliness are optional. Comments are optional; avoid entering medical details.

Only one response is allowed per visit. The dashboard shows the average rating, the percentage of positive ratings (4 or 5 out of 5) and the response count. Always read the response count alongside visit volume: voluntary feedback may not represent every patient.
    `,
  },

  {
    id: 'executive-dashboard-kpis',
    section: 'Pilotage', sectionEn: 'Management',
    title: 'Lire le tableau de bord de performance',
    titleEn: 'Read the executive performance dashboard',
    roles: ['admin'],
    tags: ['KPI', 'indicateurs', 'dashboard', 'tableau de bord', 'performance', 'marge', 'waiting time', 'turnaround'],
    content: `
Le tableau de bord administrateur regroupe les indicateurs de volume, de finances, de qualité et de continuité. La période de la nouvelle section est de 30 jours; les temps d'attente existants sont affichés séparément sur 7 jours.

**Définitions principales**
- Satisfaction : moyenne des retours de 1 à 5; taux positif = notes 4–5. Le nombre de réponses est affiché.
- Complétude documentaire : consultations terminées dont les champs subjectifs/motif, examen, diagnostic, plan et signature sont présents.
- Suivi réalisé : obligations arrivées à échéance dans la période et clôturées comme terminées; annulations et refus documentés sont exclus du dénominateur.
- Contrôle HTA : patients actifs du registre avec dernière PA dans les 90 jours et sous leurs cibles.
- Contrôle diabète : patients actifs du registre avec dernière HbA1c dans les 180 jours et sous leur cible.
- Rendez-vous honorés : rendez-vous passés au statut arrivé, divisés par les rendez-vous passés programmés ou arrivés; annulations exclues.
- Délai laboratoire : moyenne entre l'heure de prescription et le dernier résultat enregistré de l'examen pour les examens internes terminés disposant d'un horodatage.
- Chiffre d'affaires facturé : sommes des frais par catégorie, selon la date du service. Encaissements : montants alloués aux frais selon la date du paiement (ils peuvent concerner des frais d'une période antérieure). La marge contributive n'est calculée que sur la part du chiffre d'affaires facturé pour laquelle un coût direct est renseigné.

**Interpréter la couverture**
Un tiret signifie qu'aucun dénominateur ou aucune donnée exploitable n'est disponible; ce n'est pas un zéro. Les mesures HTA/diabète affichent leur couverture. Les coûts non renseignés ne sont jamais considérés comme nuls. Les créances d'assurance dont la part patient/assureur n'est pas classée apparaissent séparément comme soldes à classifier. La satisfaction doit être interprétée avec le nombre de réponses.

**Configurer les coûts**
Dans **Administration → Tarifs → Services**, renseignez les coûts des consultations et autres services tarifés. Dans les onglets **Laboratoire** et **Imagerie**, renseignez les coûts directs des tests, bilans et examens. Pour les produits pharmaceutiques, le coût provient du coût d'achat enregistré sur le produit. Le tableau de bord n'invente pas les coûts manquants.
    `,
    contentEn: `
The administrator dashboard brings together volume, financial, quality and continuity indicators. The new KPI section covers 30 days; the existing wait-time analytics are shown separately over 7 days.

**Main definitions**
- Satisfaction: average rating from 1 to 5; positive rate = ratings 4–5. Response count is displayed.
- Documentation completeness: completed consultations with subjective/chief complaint, examination, diagnosis, plan and signature present.
- Follow-up completion: obligations due in the selected period and closed as completed; documented cancellations and patient refusals are excluded from the denominator.
- Hypertension control: active registry patients with a latest BP within 90 days and below their individual targets.
- Diabetes control: active registry patients with a latest HbA1c within 180 days and below their individual target.
- Kept appointments: past appointments marked arrived divided by past appointments still scheduled or arrived; cancellations are excluded.
- Laboratory turnaround: average time from order to the last recorded result for the test item for completed in-house tests with a result timestamp.
- Billed revenue: charge totals by category, based on service date. Cash collected: payment allocations by payment date (these may relate to charges from an earlier period). Contribution margin is calculated only on billed revenue for which a direct cost has been recorded.

**Interpreting coverage**
A dash means there is no denominator or usable data; it does not mean zero. Hypertension/diabetes measures show assessment coverage. Missing costs are never treated as zero. Insurance receivables without a reliable patient/insurer split are shown separately as unclassified balances. Satisfaction must be interpreted alongside the number of responses.

**Entering costs**
In **Administration → Pricing → Services**, enter direct costs for consultations and other priced services. In the **Laboratory** and **Imaging** tabs, enter direct costs for tests, panels and imaging examinations. For pharmacy products, cost comes from the product's recorded purchase cost. The dashboard does not invent missing costs.
    `,
  },

  {
    id: 'inpatient-nightly-billing',
    section: 'Hospitalisations', sectionEn: 'Inpatient',
    title: 'Comprendre la facturation des nuits d\'hospitalisation',
    titleEn: 'Understand inpatient nightly billing',
    roles: ['admin', 'billing_clerk', 'doctor', 'nurse'],
    tags: ['nuit', 'nightly', 'hébergement', 'accommodation', 'tarif', 'ward', 'lit', 'billing'],
    content: `
La facturation d'hébergement fonctionne par nuit calendaire, à minuit dans le fuseau **Africa/Douala**. Le tarif du service occupé à minuit détermine la nuit facturée.

**Transferts**
Un transfert effectué avant minuit applique le tarif du nouveau service. Un transfert après minuit applique le tarif du service occupé à minuit.

**Admissions et sorties**
Une admission après minuit commence à générer une nuit à la prochaine échéance de minuit. Une sortie avant minuit ne génère pas de nouvelle nuit. Une sortie après minuit réconcilie la nuit déjà commencée avant de clôturer l'occupation.

**Tarifs**
Le tarif de chambre et le tarif journalier des soins infirmiers sont enregistrés au début de chaque période d'occupation. Une modification ultérieure du tarif ne modifie pas rétroactivement cette période.

**Contrôle**
Consultez le compte courant de l'hospitalisation pour voir les frais, les paiements patient/assureur et le solde. Ne lancez pas manuellement la fonction globale de facturation nocturne : le traitement automatique couvre les admissions actives de toutes les cliniques.
    `,
    contentEn: `
Accommodation billing runs by calendar night, at midnight in the **Africa/Douala** timezone. The ward occupied at midnight determines the night's charge.

**Transfers**
A transfer before midnight uses the new ward's tariff. A transfer after midnight uses the tariff of the ward occupied at midnight.

**Admissions and discharges**
An admission after midnight starts accruing a night at the next midnight cutoff. A discharge before midnight creates no new night. A discharge after midnight reconciles the night already started before closing the occupancy interval.

**Tariffs**
The room and daily nursing tariffs are snapshotted when each occupancy interval starts. A later tariff change does not retroactively alter that interval.

**Review**
Use the inpatient running account to review charges, patient/insurer payments and outstanding balances. Do not manually invoke the global nightly billing function: the automated process covers active admissions across all clinics.
    `,
  },

  // ─── TROUBLESHOOTING ──────────────────────────────────────────────────────

  {
    id: 'common-errors',
    section: 'Résolution de problèmes', sectionEn: 'Troubleshooting',
    title: 'Problèmes fréquents et solutions',
    titleEn: 'Common problems and solutions',
    roles: ['admin', 'receptionist', 'doctor', 'nurse', 'pharmacist', 'lab_technician', 'billing_clerk'],
    tags: ['erreur', 'error', 'bloqué', 'stuck', 'bug', 'problème', 'problem', 'paiement', 'payment', 'stock', 'session', 'rôle', 'role'],
    content: `
**La visite est bloquée sur "En attente de paiement" alors que le patient a payé**
Rechargez la page. Si le statut ne change pas, un bouton **Continuer** devrait apparaître — le paiement a été enregistré mais l'écran ne s'est pas mis à jour. Cliquez Continuer.

**Je ne vois pas un patient dans la liste**
Vérifiez que vous cherchez dans la bonne clinique. Si vous êtes en charge de plusieurs cliniques, votre accès est limité à celle liée à votre compte. Contactez votre administrateur si vous pensez avoir accès à une autre clinique.

**Une action m'est refusée alors que je devrais normalement y avoir droit**
Si un rôle secondaire vous a été accordé, vérifiez que vous êtes bien basculé sur ce rôle — le sélecteur de rôle se trouve en bas du menu latéral (ordinateur) ou dans la barre du haut (mobile). Chaque action reste soumise au rôle **actuellement actif**, pas seulement à ce que vous avez le droit de faire en théorie.

**Un médicament ne peut pas être marqué "Administré" dans le MAR**
Le médicament doit d'abord être dispensé par la pharmacie. Le bouton reste désactivé tant que la pharmacie n'a pas délivré au moins la dose à administrer.

**Mon compte a été désactivé**
Contactez votre administrateur de clinique. Seul un administrateur peut réactiver un compte.

**L'invitation n'a pas été reçue**
Vérifiez le dossier spam. Si l'email n'est pas là, l'administrateur peut vérifier que l'adresse saisie est correcte et renvoyer l'invitation depuis le panneau Personnel.

**Un tarif de service ne peut pas être créé (erreur "service_code")**
Chaque service doit avoir un code unique. Le code est généré automatiquement depuis le nom — si deux services ont des noms similaires, modifiez manuellement le code proposé pour le rendre unique.

**Les résultats de laboratoire n'apparaissent pas chez le médecin**
Les résultats ne sont visibles qu'une fois **validés** par le technicien de laboratoire (ou, pour un examen complété par photo, une fois la pièce jointe marquée terminée). Les résultats saisis mais non validés restent en attente, dans l'onglet File active du Laboratoire.
    `,
    contentEn: `
**The visit is stuck on "Awaiting payment" even though the patient has paid**
Reload the page. If the status doesn't change, a **Continue** button should appear — the payment was registered but the screen didn't update. Click Continue.

**I can't find a patient in the list**
Check that you're searching in the correct clinic. If you manage multiple clinics, your access is limited to the one linked to your account. Contact your administrator if you believe you should have access to another clinic.

**I'm being denied an action I should normally be allowed to do**
If you've been granted a secondary role, check that you've actually switched to it — the role selector is at the bottom of the left sidebar (desktop) or in the top bar (mobile). Every action stays subject to whichever role is **currently active**, not just what you're allowed to do in theory.

**A medication can't be marked "Administered" in the MAR**
The medication must first be dispensed by the pharmacy. The button stays disabled until the pharmacy has delivered at least the dose to be administered.

**My account has been deactivated**
Contact your clinic administrator. Only an administrator can reactivate an account.

**The invitation email was not received**
Check the spam folder. If the email isn't there, the administrator can verify the entered address is correct and resend the invitation from the Staff panel.

**A service price can't be created (service_code error)**
Each service must have a unique code. The code is auto-generated from the name — if two services have similar names, manually edit the suggested code to make it unique.

**Lab results don't appear for the doctor**
Results are only visible once **verified** by the lab technician (or, for a test completed via photo, once the attachment is marked complete). Results entered but not verified remain pending, in the Laboratory's Active Queue tab.
    `,
  },

  // ─── PRINT ────────────────────────────────────────────────────────────────

  {
    id: 'printing',
    section: 'Impressions', sectionEn: 'Printing',
    title: 'Imprimer les documents officiels',
    titleEn: 'Printing official documents',
    roles: ['admin', 'receptionist', 'doctor', 'pharmacist', 'nurse', 'billing_clerk'],
    tags: ['imprimer', 'print', 'reçu', 'receipt', 'ordonnance', 'prescription', 'compte-rendu', 'consultation report', 'résumé', 'discharge', 'labo', 'lab', 'étiquette', 'label', 'bilingue', 'bilingual'],
    content: `
Tous les documents imprimables sont accessibles depuis la fiche du patient ou depuis l'historique de la transaction concernée. Cliquez le lien **Imprimer** pour ouvrir une page d'impression dédiée, puis utilisez **Ctrl+P** (ou Cmd+P sur Mac) pour imprimer ou enregistrer en PDF.

**Documents disponibles**
- **Reçu de paiement** — depuis un paiement finalisé
- **Reçu de vente** — depuis une vente au comptoir (pharmacie POS)
- **Ordonnance médicale** — depuis une consultation terminée
- **Compte-rendu de consultation** — depuis une consultation terminée
- **Rapport de laboratoire** — depuis les résultats de laboratoire validés
- **Étiquette médicament** — depuis un article dispensé
- **Résumé de sortie** — depuis un dossier d'hospitalisation clôturé

**Format bilingue**
Tous les documents imprimables affichent les libellés en **Français et en English** simultanément, conformément au statut bilingue officiel du Cameroun. Les données du patient (nom, diagnostic, résultats) restent dans la langue de saisie.

**Adapter l'impression**
Dans la boîte de dialogue d'impression de votre navigateur, désactivez "En-têtes et pieds de page" pour un rendu plus propre. Pour les étiquettes médicaments, imprimez sur papier A4 et découpez selon le cadre.
    `,
    contentEn: `
All printable documents are accessible from the patient's record or from the history of the relevant transaction. Click the **Print** link to open a dedicated print page, then use **Ctrl+P** (or Cmd+P on Mac) to print or save as PDF.

**Available documents**
- **Payment receipt** — from a finalised payment
- **Sales receipt** — from a counter sale (pharmacy POS)
- **Medical prescription** — from a completed consultation
- **Consultation report** — from a completed consultation
- **Laboratory report** — from verified laboratory results
- **Medication label** — from a dispensed item
- **Discharge summary** — from a closed inpatient record

**Bilingual format**
All printable documents display labels in **French and English** simultaneously, in accordance with Cameroon's official bilingual status. Patient data (name, diagnosis, results) remains in the language it was entered in.

**Adjusting the print**
In your browser's print dialog, disable "Headers and footers" for a cleaner output. For medication labels, print on A4 paper and cut along the frame.
    `,
  },
]

export function getArticlesForRole(role: StaffRole): DocArticle[] {
  return DOC_ARTICLES.filter(a => a.roles.includes(role))
}

export function getSectionsForRole(role: StaffRole, lang: 'fr' | 'en'): Array<{ title: string; articles: DocArticle[] }> {
  const articles = getArticlesForRole(role)
  const sectionMap = new Map<string, DocArticle[]>()
  for (const a of articles) {
    const key = lang === 'fr' ? a.section : a.sectionEn
    if (!sectionMap.has(key)) sectionMap.set(key, [])
    sectionMap.get(key)!.push(a)
  }
  return Array.from(sectionMap.entries()).map(([title, arts]) => ({ title, articles: arts }))
}