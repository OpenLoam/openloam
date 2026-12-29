# Move your blog here or elsewhere

You can take all your blog posts to another platform, and move posts in from WordPress.

## Tags and languages

If your site has several languages, a tag can belong to one of them or to all languages. Choose this under **Blog → Tags**, when you add a tag or with the pencil next to it.

- When you write a post, you are offered the tags for its language and those for all languages.
- Visitors see a tag in the blog's filter only if it belongs to their language, or to all, and at least one post there has it.
- If you change the language of a post or a tag, tags already chosen stay on the post. They are marked with their language in the post form.
- Two tags cannot have the same name, even in different languages. Use one tag and set it to **All languages**.
- Renaming a tag does not change its address, so links to it keep working.

## Export

Under **Blog**, choose **Export blog** and a format:

- **WordPress (WXR)**: the standard format for blogs. Read by WordPress (Tools → Import) and by other platforms that import from WordPress. Images stay as links to this site, so keep the site running until the new platform has fetched them.
- **Markdown (zip)**: one text file per post with title, date, tags and language at the top, plus all images. Works with site builders such as Hugo, Jekyll and Astro.

All posts are included: published, drafts and scheduled. Comments from a previous blog are included in the WordPress file, but not in the Markdown zip. Comments you have switched off are also in the file: they stay hidden if you import it into another site of this kind, but WordPress shows them. Not included: Discord threads, the "Show on home page" setting, the cover image focal point and scheduled unpublishing.

## Import from WordPress

1. Export in WordPress: **Tools → Export → Posts** (or All content). You get an .xml file.
2. To bring the images: zip the `wp-content/uploads` folder. WordPress.com has **Export media library**.
3. Under **Blog**, choose **Import from WordPress**, pick the .xml file and, if you have it, the zip with images.
4. Choose the language of the posts and check the preview. It shows how many posts will be imported, which already exist and what is left out.

How the import works:

- Posts become **drafts** unless you tick **Keep publishing status**. A draft keeps its original date when you publish it.
- Posts with a **password** in WordPress always become drafts, because posts here can't have one. The preview names them.
- Existing posts are never overwritten. If an address is taken, the new post gets a number at the end. A post with the same title and address as an existing one is skipped, so you can run the import again.
- Only blog posts are imported, not pages such as "About me". Categories and tags become tags. New tags belong to the language you chose for the import; a tag you already have keeps its language. If it belongs to another language you get a message with its name, and can set it to **All languages**.
- Images are never fetched from the old site. Images missing from the zip are removed from the posts.
- Author names come along and are shown on the posts (no accounts are created). Visitors who use an old address are sent on to the post here.
- Approved comments come along, but not from posts that already exist here.

## Comments from the previous blog

Imported comments are shown under the post, only for reading. Names, email addresses and other details about the people who wrote them are never read in: each comment is shown as "Reader" or "The author", with its date. A name can still be mentioned in the text itself.

- **Search and delete:** under **Blog**, choose **Old comments**. Use it if someone asks you to remove what they wrote.
- **Switch off for the whole blog:** the checkbox at the top of **Old comments**.
- **Switch off for one post:** open the post and use **Show comments from the previous blog**.

Comments that are switched off are only visible to you as an admin.
