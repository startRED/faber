; The installer's own sentences; NSIS brings the rest in each language. Written by hand, like ui/locales.
!macro Words id closeFaber otherFolder alreadyInstalling noRoom desktopShortcut deleteData
  LangString closeFaber ${LANG_${id}} "${closeFaber}"
  LangString otherFolder ${LANG_${id}} "${otherFolder}"
  LangString alreadyInstalling ${LANG_${id}} "${alreadyInstalling}"
  LangString noRoom ${LANG_${id}} "${noRoom}"
  LangString desktopShortcut ${LANG_${id}} "${desktopShortcut}"
  LangString deleteData ${LANG_${id}} "${deleteData}"
!macroend

!insertmacro Words ENGLISH \
  "Faber is open. Press OK to close it and go on." \
  "Choose another folder: Faber cannot be installed here." \
  "Faber is already being installed." \
  "There is not enough room on this disk to install Faber." \
  "Create a desktop shortcut" \
  "Delete the application data"
!insertmacro Words PORTUGUESEBR \
  "O Faber está aberto. Aperte OK para fechar e continuar." \
  "Escolha outra pasta: o Faber não pode ser instalado nesta." \
  "O Faber já está sendo instalado." \
  "Não há espaço suficiente neste disco para instalar o Faber." \
  "Criar um atalho na área de trabalho" \
  "Apagar os dados do aplicativo"
!insertmacro Words SPANISH \
  "Faber está abierto. Pulsa Aceptar para cerrarlo y seguir." \
  "Elige otra carpeta: Faber no se puede instalar en esta." \
  "Faber ya se está instalando." \
  "No hay espacio suficiente en este disco para instalar Faber." \
  "Crear un acceso directo en el escritorio" \
  "Eliminar los datos de la aplicación"
!insertmacro Words FRENCH \
  "Faber est ouvert. Appuyez sur OK pour le fermer et continuer." \
  "Choisissez un autre dossier : Faber ne peut pas être installé dans celui-ci." \
  "Faber est déjà en cours d'installation." \
  "Il n'y a pas assez de place sur ce disque pour installer Faber." \
  "Créer un raccourci sur le bureau" \
  "Supprimer les données de l'application"
!insertmacro Words GERMAN \
  "Faber ist geöffnet. Mit OK wird es geschlossen und die Installation fortgesetzt." \
  "Wählen Sie einen anderen Ordner: Hier kann Faber nicht installiert werden." \
  "Faber wird bereits installiert." \
  "Auf diesem Datenträger ist nicht genug Platz, um Faber zu installieren." \
  "Eine Verknüpfung auf dem Desktop erstellen" \
  "Die Anwendungsdaten löschen"
