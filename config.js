"use strict";
/* ============================================================
   CONFIGURAÇÃO DO GOOGLE DRIVE  —  PREENCHER AQUI (único sítio)
   Como obter cada valor: ver README.md ("Configurar o Google Cloud").
   Nada disto é segredo: o CLIENT_ID e a API_KEY são públicos por natureza;
   a API_KEY deve ser restrita ao domínio do GitHub Pages no Google Cloud.
   Enquanto estiverem com "COLE_AQUI", a app funciona só com dados locais.
   ============================================================ */
const CONFIG_DRIVE = {
    CLIENT_ID: "398165116760-qt5lf8hqiekdanj9c1scbp2s9kp3trv1.apps.googleusercontent.com",
    API_KEY: "AIzaSyC1KWumrZxmXPD_v-dWA2-4jyWphckT450",   // necessária ao Google Picker
    // ID da Google Sheet partilhada: é o trecho entre /d/ e /view no link do ficheiro no Drive.
    // Preenchido, o Picker mostra só esse ficheiro e a app deixa de oferecer "Trocar ficheiro".
    FILE_ID: "1QHbPulmrFZgOq1AxfiPQtErrtMqhIVClTpFwphze1Ro",
    APP_ID: "398165116760"                              // número do projeto Cloud; necessário para o escopo drive.file
};
