# Create a course and lessons

Go to **Courses** in the admin and choose to add a new course.

1. Fill in the title, a short description and an image. A new course is unpublished until you switch on Published.
2. Set the price, or mark the course as free. Paid courses need payments to be set up first (see "Connect Stripe").
3. Add a **module**. A module is a chapter that groups lessons.
4. Add **lessons** inside the module. A lesson can hold text, images, a video link and attachments. Paste the video link or embed code from your video service.
5. Create a **cohort** (a course round). Without a cohort nobody can sign up for the course. If you only want a course that people take at their own pace, use the one-click button for a self-paced cohort. See "Cohorts and drip".
6. When everything looks right, publish the course.

Tips:

- Tick **free preview** on a lesson to let anyone, even people who are not logged in, open it from the course page. It is a good way to show what the course is like.
- Use **Duplicate** on a course, module or lesson to copy it as a starting point. A copied course is unpublished. A copied module or lesson lands right after the original and is visible at once if the course is published. Webinar times, live links and Discord channels are not copied, and the reminder email of a copied module starts switched off. The copy uses the same image and attachment files as the original, so do not delete those files from the media library while either one needs them.
- Paid video should come from a service that can limit playback to your own domain. YouTube is only suitable for open material.
- **Attachments are not locked.** Only people who can open the lesson see them there, but anyone who gets the link to a file can open it without logging in, for example if a participant shares it. Do not attach files that must stay behind a purchase.

## Captions for the trailer

A film with speech needs captions, for people who cannot hear it and for those who watch without sound.

- **The trailer is on a video service** (Bunny, Vimeo or YouTube): add the captions there.
- **The trailer is a link to a video file:** a field for captions appears under the link. Choose a .vtt file (WebVTT) and its language, and save the course. The captions are switched on from the start, and visitors can turn them off in the player.

The captions are saved with the course and follow along when you export or duplicate it. If you change the link to another film, choose a caption file for that one. If the field does not appear for a video file, the site's database needs to be updated first.

Related: "Cohorts and drip", "Remove participants", "Export and import a course".

## Delete a course

A course that has purchases or invoices cannot be deleted, because they are accounting records that must be kept. This also applies when the purchase is refunded, the invoice is cancelled or the buyer's account is deleted. The same goes for services, and for events with paid sign-ups. If someone has started a payment that is not finished, try again the next day.

Do this instead:

- **Unpublish it:** edit the course and turn off **Published**. It is then closed to everyone except admins and the course's instructors, also to those who have bought it.
- **Stop selling it but let participants keep their access:** leave it published, close its cohorts for enrolment and turn off **Show in catalog**.

A course without purchases can be deleted, also when it has participants who joined for free. Their enrolments and progress are then deleted too. An event with only free sign-ups can also be deleted, and the sign-ups go with it. An event with paid sign-ups can be unpublished instead: it is then no longer shown, also not to those who have signed up, and no reminders are sent. Make any refunds yourself under **Payments**.

A single sign-up that belongs to a purchase cannot be removed either, not even if the event has been made free: it shows what the payment was for. If someone is not coming, make a refund under **Payments**. The sign-up is then marked as refunded and the place becomes free. If someone has started a payment for the sign-up that is not finished, try again the next day.

## Certificate when the course is finished

In the course's settings you choose **Course certificate**:

- **When all lessons are done**: participants get it automatically. Coaching lessons only count for those who bought coaching.
- **When you mark the participant as finished**: open **Users**, choose the course and press the certificate icon on the participant's row.

Participants download it as a PDF from the course page. It also has an address where anyone can check that it is valid. That page shows only the name, the course and the date.

If digital badges are switched on for your site, participants can also download the certificate as a **digital badge** (Open Badges 3.0) and add it to their LinkedIn profile. Other services can check that a badge really comes from you. A badge that has already been downloaded cannot be called back if the certificate is withdrawn, but the certificate's own page always shows what applies now. Badges are switched on by whoever runs the site, not in the admin.

You change the text under **Course certificates**, below the list of courses. Only admins see it. The look follows your design. If the course is refunded, the certificate stops being valid. If you only remove a participant, it stays valid. A copy of a course starts without certificates.
